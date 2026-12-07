package reports

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"tinycld.org/core/audit"
	"tinycld.org/core/branding"
	"tinycld.org/core/pdfrender"
)

// POST /api/reports/export answers a saved report as a file for a reader
// who can open it: the whole report, read in one page as that reader with
// the view's state, written by the format's writer and named by
// exportFileName. Every download writes one audit row. The route takes a
// signed-in session, or an OAuth token with the reports scope whose other
// scopes cover every collection the report read (refuseTokenReads).

// The refusals of an export. The limits are the spec's fixed sentences, never
// built from exportLimits, which tests shrink.
const (
	exportNoAccess    = "You no longer have access to this report."
	exportDisabled    = "Your account is disabled."
	exportBadFormat   = "The format is not pdf, xlsx or csv."
	exportSheetRows   = "This report has more than 50,000 rows. Narrow the period."
	exportPDFRows     = "This report has more than 5,000 rows. Narrow the period or download CSV."
	exportTooLong     = "The report took too long to export."
	exportCannotWrite = "Could not create the file."
)

// exportLimits: a PDF holds at most pdfRows rows, a CSV or Excel file
// sheetRows; an export stops after timeout.
var exportLimits = struct {
	pdfRows, sheetRows int
	timeout            time.Duration
}{5000, 50000, 60 * time.Second}

// exportBody is one export: a saved report the caller can view, the run's
// params and options as the run endpoint takes them, the format, and the
// reader's clock. There is no spec field: a draft cannot be exported.
type exportBody struct {
	ReportID string                     `json:"reportId"`
	Params   map[string]json.RawMessage `json:"params"`
	Options  Options                    `json:"options"`
	Format   string                     `json:"format"`
	Hour12   bool                       `json:"hour12"`
}

// exportWriter writes one format: its file extension and type, the most
// rows it holds (read at call time), whether it opens every group, whether
// it prints a header block, and the writer.
type exportWriter struct {
	Ext       string
	Mime      string
	MaxRows   func() int
	ExpandAll bool
	// Header says the file prints the header block (the params line and the
	// organization), so the export reads the param labels and the branding.
	Header bool
	// TooMany is the refusal of a report past MaxRows.
	TooMany string
	Write   func(ctx context.Context, d *exportData) ([]byte, error)
}

// exportWriters are the formats an export writes, by the body's format. A
// PDF keeps the reader's folds and sort; a CSV and an Excel file open every
// group.
var exportWriters = map[string]exportWriter{
	"csv": {
		Ext: "csv", Mime: "text/csv; charset=utf-8",
		MaxRows:   func() int { return exportLimits.sheetRows },
		ExpandAll: true, TooMany: exportSheetRows, Write: writeCSV,
	},
	"xlsx": {
		Ext: "xlsx", Mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		MaxRows:   func() int { return exportLimits.sheetRows },
		ExpandAll: true, Header: true, TooMany: exportSheetRows, Write: writeXLSX,
	},
	"pdf": {
		Ext: "pdf", Mime: "application/pdf",
		MaxRows:   func() int { return exportLimits.pdfRows },
		ExpandAll: false, Header: true, TooMany: exportPDFRows, Write: writePDF,
	},
}

// exportReader is the reader's clock: the zone (an IANA name), the hour
// cycle and the reader's day (YYYY-MM-DD).
type exportReader struct {
	Zone   string
	Hour12 bool
	Today  string
}

// exportRow is one row of the file: the row and its cells after the view's
// rule that a figure shows once (D7, visibleRows in rows.ts).
type exportRow struct {
	Row   Row
	Cells map[string]any
}

// exportData is the whole report, ready to write.
type exportData struct {
	Title    string
	ReportID string
	// Heading is the source's heading; "" for the organization's name.
	Heading string
	// Columns are the shown columns, the label column first.
	Columns []ResultColumn
	// Rows are empty for a report with no detail and no group row (D8).
	Rows    []exportRow
	Params  []ResolvedParam
	Defs    []ParamDef
	Notices []Notice
	// ParamLabels are the shown labels of each choice param from a source,
	// by param id, keyed as the client's ChoiceLabels, for ParamsLine.
	ParamLabels map[string]map[string]string
	// SpecLines are the spec's own header lines that print (specHeaderLines),
	// under the period; the CSV prints none.
	SpecLines []string
	// EmptyText is the spec's own text for a report with no rows; "" for the
	// engine's words.
	EmptyText string
	Reader    exportReader
	Display   exportDisplay
	Format    *exportFormatter
	Made      time.Time
	// Org is the organization's name, logo and brand color; the zero Org for
	// a format with no header block.
	Org branding.Org
}

// headingText is the header's first line: the source's heading, else the
// organization's name.
func (d *exportData) headingText() string {
	if d.Heading != "" {
		return d.Heading
	}
	return d.Org.Name
}

// periodWords is the report's period in words; "" for a report with none.
func (d *exportData) periodWords() string {
	period := firstDateParam(d.Defs)
	if period == nil {
		return ""
	}
	return d.Format.PeriodWords(period, resolvedOf(d.Params, period.ID))
}

// emptyText is the view's text for a report with no rows: the spec's own
// text when it has one, else the engine's "No rows" words.
func (d *exportData) emptyText() string {
	if d.EmptyText != "" {
		return d.EmptyText
	}
	period := firstDateParam(d.Defs)
	if period == nil {
		return d.Format.EmptyText(nil, nil)
	}
	return d.Format.EmptyText(period, resolvedOf(d.Params, period.ID))
}

// paramsLine names every param but the period with its value.
func (d *exportData) paramsLine() string {
	return d.Format.ParamsLine(d.Defs, d.Params, d.ParamLabels)
}

// exportFile is a written file and what its audit row names.
type exportFile struct {
	Name     string
	Mime     string
	Bytes    []byte
	Rows     int
	Title    string
	ReportID string
	Format   string
}

func handleExport(re *core.RequestEvent) error {
	if re.Auth.GetBool("disabled") {
		return re.ForbiddenError(exportDisabled, nil)
	}
	var body exportBody
	if err := decodeStrict(re, &body, "a report export"); err != nil {
		return err
	}
	file, err := buildExport(re, body)
	if err != nil {
		return err
	}
	if err := writeExportAudit(re, "report.export", file, nil); err != nil {
		log.ErrorContext(re.Request.Context(), "report export: audit row not written", "reportId", file.ReportID, "err", err)
		return re.InternalServerError(exportCannotWrite, nil)
	}
	ext := exportWriters[file.Format].Ext
	re.Response.Header().Set("Content-Disposition", pdfrender.ContentDisposition(strings.TrimSuffix(file.Name, "."+ext), ext))
	re.Response.Header().Set("Access-Control-Expose-Headers", "Content-Disposition")
	re.Response.Header().Set("Cache-Control", "no-store")
	return re.Blob(http.StatusOK, file.Mime, file.Bytes)
}

// writeExportAudit writes the one audit row of a download (report.export) or
// a sent email (report.email): the report, the format, the rows the file
// holds, and extra (an email's recipients).
func writeExportAudit(re *core.RequestEvent, action string, file *exportFile, extra map[string]any) error {
	metadata := map[string]any{"format": file.Format, "rows": file.Rows}
	for k, v := range extra {
		metadata[k] = v
	}
	return audit.Log(re.App, action, reportsCollection, file.ReportID, file.Title, re, metadata)
}

// buildExport reads the report the body names as the caller and writes it
// in the body's format. A refusal is an error to answer as it is.
func buildExport(re *core.RequestEvent, body exportBody) (*exportFile, error) {
	writer, ok := exportWriters[body.Format]
	if !ok {
		return nil, re.BadRequestError(exportBadFormat, fieldError("format", "invalid_format", exportBadFormat))
	}
	if body.ReportID == "" {
		return nil, re.BadRequestError("The request has no reportId.", fieldError("reportId", "required", "The report to export is required."))
	}
	rec, err := viewableReport(re, body.ReportID)
	if err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) && apiErr.Status == http.StatusForbidden {
			return nil, re.ForbiddenError(exportNoAccess, fieldError("reportId", "no_access", exportNoAccess))
		}
		return nil, err
	}
	spec, loaded, err := Load(specBytes(rec))
	if err != nil {
		return nil, runError(re, err)
	}
	display, err := exportDisplayOf(body.Options.Display)
	if err != nil {
		return nil, re.BadRequestError("The display options are not valid.", fieldError("options.display", "invalid", "The display options are not valid."))
	}
	ctx, cancel := context.WithTimeout(re.Request.Context(), exportLimits.timeout)
	defer cancel()

	res, whole, err := readWholeReport(ctx, re, spec, loaded, body, writer)
	// Before every answer that says something of the rows: an error of the
	// run, and "too many rows".
	if res != nil {
		if refused := refuseTokenReads(re, spec, res); refused != nil {
			return nil, refused
		}
	}
	if err != nil {
		return nil, exportRunError(re, ctx, err)
	}
	if !whole {
		return nil, re.Error(http.StatusUnprocessableEntity, writer.TooMany, nil)
	}
	labels := map[string]map[string]string{}
	var org branding.Org
	if writer.Header {
		var read []string
		labels, read, err = readParamLabels(ctx, re, spec, body, res.Params)
		// The labels are read by statements of their own, after the run; an
		// error of such a read is an answer too.
		res.collections = append(res.collections, read...)
		if refused := refuseTokenReads(re, spec, res); refused != nil {
			return nil, refused
		}
		if err != nil {
			return nil, exportRunError(re, ctx, err)
		}
		org = branding.Load(re.App)
	}
	if ctx.Err() != nil {
		return nil, exportRunError(re, ctx, ctx.Err())
	}
	loc := readerZone(body.Options.TimeZone)
	day, err := todayOf(body.Options.Today, "options.today", loc)
	if err != nil {
		return nil, runError(re, err)
	}
	today := day.Format(time.DateOnly)
	data := &exportData{
		Title:       rec.GetString("title"),
		ReportID:    rec.Id,
		Heading:     res.Heading,
		Columns:     shownExportColumns(res.Columns, display.Hidden),
		Rows:        exportRows(res.Rows, spec, res.Columns),
		Params:      res.Params,
		Defs:        spec.Params,
		Notices:     res.Notices,
		ParamLabels: labels,
		SpecLines:   specHeaderLines(spec, res),
		EmptyText:   spec.EmptyText,
		Reader:      exportReader{Zone: body.Options.TimeZone, Hour12: body.Hour12, Today: today},
		Display:     display,
		Format:      newExportFormatter(display, body.Options.TimeZone, body.Hour12),
		Made:        time.Now(),
		Org:         org,
	}
	bytes, err := writer.Write(ctx, data)
	if err != nil {
		// The PDF render has a deadline of its own and wraps it in its error.
		if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
			return nil, re.Error(http.StatusRequestTimeout, exportTooLong, nil)
		}
		log.ErrorContext(re.Request.Context(), "report export: file not written", "reportId", rec.Id, "format", body.Format, "err", err)
		return nil, re.InternalServerError(exportCannotWrite, nil)
	}
	return &exportFile{
		Name:     exportFileName(data.Title, spec.Params, res.Params, today, writer.Ext),
		Mime:     writer.Mime,
		Bytes:    bytes,
		Rows:     len(data.Rows),
		Title:    data.Title,
		ReportID: rec.Id,
		Format:   body.Format,
	}, nil
}

// exportRunError answers a failed read: a deadline is the export's own
// refusal; any other error is the run's (runError).
func exportRunError(re *core.RequestEvent, ctx context.Context, err error) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, ErrTimeout) {
		return re.Error(http.StatusRequestTimeout, exportTooLong, nil)
	}
	return runError(re, err)
}

// exportDisplayOf reads the view's display options; a request with none has
// the defaults (DEFAULT_DISPLAY).
func exportDisplayOf(raw json.RawMessage) (exportDisplay, error) {
	display := defaultDisplay
	display.Hidden = []string{}
	if len(raw) == 0 || string(raw) == "null" {
		return display, nil
	}
	if err := json.Unmarshal(raw, &display); err != nil {
		return exportDisplay{}, err
	}
	return display, nil
}

// readWholeReport runs the report as the reader in one page of maxRows+1
// rows (Request.PageCap). It never reads a second page: each page of a
// grouped run computes every group level again, so pages of maxPage rows
// cost pages x rows.
//
// It returns whole = false with no error when the report holds more rows
// than the writer takes: the page is past maxRows, or a row follows it. It
// also does so when the run stops before its details because its group rows
// already count more (errPastRows), and when a cap stops the run, so no file
// is ever cut short. A failed run gives the same, beside its error.
//
// The result holds only what the run read (Result.collections).
func readWholeReport(ctx context.Context, re *core.RequestEvent, spec *Spec, loaded *LoadInfo, body exportBody, writer exportWriter) (res *Result, whole bool, err error) {
	maxRows := writer.MaxRows()
	limit := maxRows + 1
	opts := body.Options
	opts.Limit = limit
	opts.Cursor = ""
	if writer.ExpandAll {
		opts.ExpandAll = true
		opts.Expand, opts.Collapse = nil, nil
	}
	req := Request{
		Spec: spec, Loaded: loaded, Params: body.Params, Options: opts,
		Auth: re.Auth, Headers: ruleHeaders(re.Request.Header), Query: ruleQuery(re.Request.URL.Query()), RowCap: limit, PageCap: limit,
	}
	if writer.ExpandAll {
		// With every group open, a paged grouped run whose group statement
		// already counts more rows than maxRows stops before its detail
		// statement (pastRefusal): the same refusal, without the largest read.
		req.refuseOver = maxRows
	}
	res, err = Run(ctx, re.App, req)
	if errors.Is(err, errPastRows) {
		return res, false, nil
	}
	if err != nil {
		return res, false, err
	}
	read := &Result{collections: res.collections}
	// A page ends one row short of its limit when a group row and its opening
	// row do not both fit (cutPage): a next page means a row past maxRows.
	if len(res.Rows) > maxRows || (res.Page != nil && res.Page.Next != "") {
		return read, false, nil
	}
	res.Notices = uniqueNotices(res.Notices)
	capped := slices.ContainsFunc(res.Notices, func(n Notice) bool { return n.Code == "rowCap" || n.Code == "nestCap" })
	if capped {
		return read, false, nil
	}
	return res, true, nil
}

// isSectionRow (rows.ts): a computed row inside a section belongs to it.
func isSectionRow(row Row) bool { return row.Kind == KindComputed && row.Section != "" }

// uniqueNotices (rows.ts): one notice per code. A run appends a notice each
// time it raises one, so a code can come twice; the file lists it once, with
// the sentences and columns of every occurrence.
func uniqueNotices(notices []Notice) []Notice {
	out := []Notice{}
	at := map[string]int{}
	for _, n := range notices {
		if i, ok := at[n.Code]; ok {
			out[i] = joinNotices(out[i], n)
			continue
		}
		at[n.Code] = len(out)
		out = append(out, n)
	}
	return out
}

// union (rows.ts) lists a then b, each item once.
func union(a, b []string) []string {
	out := []string{}
	for _, s := range append(slices.Clone(a), b...) {
		if !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	return out
}

// sentencesOf (rows.ts): a notice's parts, or its message as one.
func sentencesOf(n Notice) []string {
	if n.Parts != nil {
		return n.Parts
	}
	return []string{n.Message}
}

// joinNotices (rows.ts): one code's notices of two pages, their columns,
// conditions and sentences each once.
func joinNotices(a, b Notice) Notice {
	parts := union(sentencesOf(a), sentencesOf(b))
	out := a
	out.Message = strings.Join(parts, " ")
	out.Parts = nil
	if len(parts) > 1 {
		out.Parts = parts
	}
	if a.Columns != nil || b.Columns != nil {
		out.Columns = union(a.Columns, b.Columns)
	}
	if a.Conditions != nil || b.Conditions != nil {
		out.Conditions = union(a.Conditions, b.Conditions)
	}
	return out
}

// shownExportColumns (shownColumns in format.ts): every column the reader
// did not hide; the first is never hidden.
func shownExportColumns(columns []ResultColumn, hidden []string) []ResultColumn {
	out := make([]ResultColumn, 0, len(columns))
	for i, c := range columns {
		if i == 0 || !slices.Contains(hidden, c.ID) {
			out = append(out, c)
		}
	}
	return out
}

// hasRows (rows.ts): a result with no detail and no group row is empty;
// totals alone do not count.
func hasRows(rows []Row) bool {
	return slices.ContainsFunc(rows, func(r Row) bool { return r.Kind == KindDetail || r.Kind == KindGroup })
}

// exportRows is visibleRows (rows.ts) over the joined rows: a group row that
// its own subtotal row follows has no figures (it keeps the cells of its
// group-only columns, ResultColumn.GroupOnly), a detail row's label cell is
// not repeated, and a section's computed row under a folded section is left
// out. An empty report has no rows (D8).
func exportRows(rows []Row, spec *Spec, columns []ResultColumn) []exportRow {
	if !hasRows(rows) {
		return []exportRow{}
	}
	var groupOnly []string
	for _, c := range columns {
		if c.GroupOnly {
			groupOnly = append(groupOnly, c.ID)
		}
	}
	withSubtotal := map[string]bool{}
	folded := map[string]bool{}
	for _, r := range rows {
		if r.Kind == KindSubtotal && r.Section != "" {
			withSubtotal[r.Section] = true
		}
		if r.Kind == KindGroup && !r.Expanded {
			folded[r.ID] = true
		}
	}
	out := make([]exportRow, 0, len(rows))
	for _, r := range rows {
		if isSectionRow(r) && folded[r.Section] {
			continue
		}
		out = append(out, exportRow{Row: r, Cells: exportRowCells(r, withSubtotal, spec, groupOnly)})
	}
	return out
}

// endsInSubtotal (rows.ts): the engine ends this group row with its own
// subtotal row: an open group of a level with subtotals; in a layout report
// every group of such a level, and every layout section (level 1).
func endsInSubtotal(row Row, spec *Spec) bool {
	isLayout := len(spec.Layout) > 0
	level := row.Level
	if level == 0 {
		level = row.Depth + 1
	}
	hasSubtotals := (isLayout && level == 1) || (level-1 < len(spec.Groups) && spec.Groups[level-1].Subtotals)
	return hasSubtotals && (row.Expanded || isLayout)
}

// exportRowCells is rowCells (rows.ts): a group row that ends in a subtotal
// keeps only the cells of the group-only columns (each <id> and <id>@ key).
func exportRowCells(row Row, withSubtotal map[string]bool, spec *Spec, groupOnly []string) map[string]any {
	switch {
	case row.Kind == KindGroup && (withSubtotal[row.ID] || endsInSubtotal(row, spec)):
		cells := map[string]any{}
		for key, v := range row.Cells {
			if isGroupOnlyKey(key, groupOnly) {
				cells[key] = v
			}
		}
		return cells
	case row.Kind == KindDetail && row.LabelColumn != "":
		cells := make(map[string]any, len(row.Cells))
		for id, v := range row.Cells {
			if id != row.LabelColumn {
				cells[id] = v
			}
		}
		return cells
	}
	return row.Cells
}

// isGroupOnlyKey is true for a group-only column's cell <id> and its <id>@
// cells.
func isGroupOnlyKey(key string, groupOnly []string) bool {
	return slices.ContainsFunc(groupOnly, func(id string) bool {
		return key == id || strings.HasPrefix(key, id+"@")
	})
}

// readParamLabels reads the shown labels of each choice param from a source
// whose header text names its choices (at most namedChoices of them), as the
// chips read them: the values' labels, and each whole group's label. read
// names the collections its statements selected rows from, beside an error
// too.
func readParamLabels(ctx context.Context, re *core.RequestEvent, spec *Spec, body exportBody, resolved []ResolvedParam) (out map[string]map[string]string, read []string, err error) {
	out = map[string]map[string]string{}
	headers, query := ruleHeaders(re.Request.Header), ruleQuery(re.Request.URL.Query())
	for _, def := range spec.Params {
		r := resolvedOf(resolved, def.ID)
		if def.OptionsFrom == nil || r == nil || r.Unset || r.Type != ParamChoice {
			continue
		}
		values := choiceValues(*r)
		if len(values)+len(r.Groups) > namedChoices {
			continue
		}
		ask := OptionsRequest{
			Spec: spec, Param: def.ID, Params: body.Params, Today: body.Options.Today,
			TimeZone: body.Options.TimeZone, Auth: re.Auth, Headers: headers, Query: query,
		}
		labels := map[string]string{}
		if len(values) > 0 {
			ask.Values = values
			page, err := ReadParamOptions(ctx, re.App, ask)
			if page != nil {
				read = append(read, page.collections...)
			}
			if err != nil {
				return nil, read, err
			}
			for _, o := range page.Options {
				labels[o.Value] = optionText(o.Label, o.Type, o.Currency)
			}
		}
		if len(r.Groups) > 0 {
			ask.Values, ask.Limit = nil, 1
			page, err := ReadParamOptions(ctx, re.App, ask)
			if page != nil {
				read = append(read, page.collections...)
			}
			if err != nil {
				return nil, read, err
			}
			for _, g := range page.Groups {
				labels[groupLabelKey(g.Value)] = optionText(g.Label, g.Type, g.Currency)
			}
		}
		out[def.ID] = labels
	}
	return out, read, nil
}

// optionText (param-options.ts): an option's or a group's label as shown, a
// typed label formatted as a cell of its type with the default display.
func optionText(label string, t FieldType, currency string) string {
	if t == "" {
		return label
	}
	var value any = label
	if t == Number || t == Money || t == Percent {
		n, err := strconv.ParseFloat(strings.TrimSpace(label), 64)
		if err != nil || !isFinite(n) {
			return label
		}
		value = n
	}
	return newExportFormatter(defaultDisplay, "", false).typedLabelText(t, value, currency)
}

func isFinite(n float64) bool { return n == n && n-n == 0 }

// maxFileNameRunes bounds the name part of an export's file name.
const maxFileNameRunes = 80

// exportFileName names an export's file: the report's title in lower case,
// words joined by "-", every character but letters, marks, digits and "-"
// removed, at most 80 characters ("report" when nothing is left); then the
// date part: the period ("2026-01-01-to-2026-11-15"), an as-of day
// ("as-of-2026-11-15"), a single day, or the reader's day (today) for a
// report with no date param, an unset one, or all dates. The download, the
// email attachment and the dialog's line all use this name.
func exportFileName(title string, defs []ParamDef, params []ResolvedParam, today, ext string) string {
	return fileNameStem(title) + "-" + fileNameDate(defs, params, today) + "." + ext
}

// fileNameStem is the name part of exportFileName.
func fileNameStem(title string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(title) {
		switch {
		case unicode.IsSpace(r) || r == '-':
			dash = true
		case unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsDigit(r):
			if dash && b.Len() > 0 {
				b.WriteByte('-')
			}
			dash = false
			b.WriteRune(r)
		}
	}
	stem := b.String()
	if utf8.RuneCountInString(stem) > maxFileNameRunes {
		stem = string([]rune(stem)[:maxFileNameRunes])
	}
	stem = strings.Trim(stem, "-")
	if stem == "" {
		return "report"
	}
	return stem
}

// fileNameDate is the date part of exportFileName.
func fileNameDate(defs []ParamDef, params []ResolvedParam, today string) string {
	period := firstDateParam(defs)
	if period == nil {
		return today
	}
	r := resolvedOf(params, period.ID)
	if r == nil || r.Unset {
		return today
	}
	day, _ := r.Value.(string)
	switch {
	case period.Type == ParamDateRange && r.From != "" && r.To != "":
		return r.From + "-to-" + r.To
	case period.Type == ParamAsOf && isDay(day):
		return "as-of-" + day
	case period.Type == ParamDate && isDay(day):
		return day
	}
	return today
}
