# Reports: the results of the Go engine

The report engine of the Go server gave these results. The TypeScript engine must give the same results. This page tells you the form of the files, how to make them again, and which Go tests have no result here.

The files are in `packages/core/server/internal/reports/corpus/`. They hold 2,988 cases and the ledger runs. The size is 4.4 MB. A script writes them: do not edit them by hand.

## The files

| File | Cases | What the reports use |
|---|---|---|
| `flat.json` | 435 | Rows, filters, sorts, links and parameters |
| `groups.json` | 906 | Group levels, totals, openings, fills and rollups |
| `formulas.json` | 1,380 | Formulas and lookups |
| `pivot.json` | 67 | Pivot columns |
| `layout.json` | 148 | Sections and rows of a statement |
| `nest.json` | 28 | Nested child rows |
| `drill.json` | 24 | Cells and rows that open another report |
| `ledger/*.json` | 27 runs | A balance report over many accounts, and three statements |
| `gate/*.json` | 5 files | SQL statements with their values, for the speed test. See "The saved statements" |
| `refusals.json` | 517 | Definitions that the Go checks refused. See "The refused definitions" |

A case is in the file of the last part of the engine that it needs. The order is: flat, groups, formulas, pivot, layout, nest, drill. So a case of `layout.json` can also have groups and formulas. The recorder looks at the whole definition: a formula in a sort key, in the label of a group or in the label of an option also puts the case in `formulas.json`. A test of a filter (`eq`, `in`, `exists`, …) and a total of a link (`sum`, `count`, …) are not formulas.

## The form of a file of cases

A file stores each equal value one time. A case refers to it by a name or by a number.

| Property | Contents |
|---|---|
| `sources` | The registered sources. `zoo.animals~2` is a second form of the source `zoo.animals`. |
| `collections` | `fields` (the name and the type of each field), `listRule` (the PocketBase rule), `view` (the SQL of a view collection) and `rows` (numbers in `records`). The rows are in the order of creation. The rows of a view are in the order of the ids. |
| `fixtures` | The sources and the collections of a case, and `users`: the id of each user, and the rows that the user can read. `refused` has the sources that the check of the sources refused, with the reason. |
| `visible` | For a collection, the ids of the rows that a user can read. |
| `specs` | The definitions of the reports. |
| `keys` | Lists of property names. |
| `records` | Rows of collections, packed. |
| `rows` | Rows of results, packed. |
| `parts` | Other values of a result, and the values of `hooks`. |
| `cases` | The cases. |

The text before `~` is the real key of a source or the real name of a collection.

A source is the registration of the Go server, without the parts that have a default value:

- The field `id` is not in the list. Each source has it: `{ key: 'id', column: 'id', label: 'ID', type: 'relation' }`, with the aggregates `count` and `countDistinct`.
- `column` is there only when it is not equal to `key`.
- A field with no `aggregates` has only `count` and `countDistinct`.
- `hooks` of a source is a list of names: the functions that the source has (`admit`, `currency`, `fiscalStartMonth`, `heading`). It is not the property `hooks` of a case, which has the answers.

A packed row is `[n, value, value, …]`. The number `n` is the position of its property names in `keys`. The property `cells` of a result row is packed in the same way.

A case has these properties:

| Property | Contents |
|---|---|
| `name` | The name of the Go test. ` #2` is the second case of that test. |
| `fixture`, `spec` | Names in `fixtures` and `specs`. |
| `user` | The name of the reader in `users` of the fixture. |
| `params`, `options` | The input of the run. An empty `expand` or `collapse` is not the same as none. |
| `cursor` | `{ area, case }`: the run starts at `page.next` of that case. See "Cursors". `{ text }`: the run gets this bad cursor. |
| `limits` | The limits of the engine that the test changed. The limits with no change are: `rowCap` 5,000 (the rows of a pivot, a layout or a nested report), `foldCap` 5,000 (the keys in `expand` or `collapse`), `pageSize` 200, `maxPage` 1,000 and `lookupColumns` 1,000. |
| `hooks` | A number in `parts`. It has the answers of the functions of a source (`currency`, `fiscalStartMonth`, `heading`) in this run. A function that the run did not call is not there. See "The functions of a source". |
| `result` | The result. `rows` has numbers in `rows`. `page` is the value. Each other property is a number in `parts`. |
| `refusal` | The run was refused: `status`, `message`, and `problems` with a `code` and a `message` at each path. |

A case has a `result` or a `refusal`, not both. The TypeScript engine has its own form of a cursor, so `page.next` is only the text `<cursor>`.

This code gives a case with all its values:

```ts
const object = (file, [n, ...values]) =>
    Object.fromEntries(file.keys[n].map((key, i) => [key, values[i]]))

const row = (file, n) => {
    const out = object(file, file.rows[n])
    return out.cells ? { ...out, cells: object(file, out.cells) } : out
}

const result = (file, { page, rows, ...parts }) => ({
    ...Object.fromEntries(Object.entries(parts).map(([key, n]) => [key, file.parts[n]])),
    page,
    rows: rows.map(n => row(file, n)),
})
```

### Cursors

1,194 cases start at a cursor of another case. That case has the same rows, reader, definition, parameters, options and limits, but not in these cases:

- In 11 cases the test changes the rows between the two pages. The other case has the rows of the page before. The tests are `TestACursorAfterAGroupWhoseParentMovedLaterSkipsNothing`, `TestACursorInAGroupThatMovedLaterSkipsAndRepeatsNothing`, `TestAGroupAddedOrRemovedBetweenPagesSkipsNoOther`, `TestAGroupedPageSeamRepeatsNoRow`, `TestAMovedGroupOffThePageIsReadOverTheGroupsAPageCanReach`, `TestAPageStartsAfterItsCursorWhenRowsChange`, `TestAPageWhoseOpenGroupWasRemovedGoesOnFromTheNextGroup`, `TestARowRemovedBetweenPagesSkipsNoOther`, `TestAnOpenedGroupKeepsItsRows`, `TestTheShownRowsReadOfAMovedGroupKeepsThePages`.
- In 14 cases the test gives a cursor to a run with another definition or other options, and the run is refused. The tests are `TestACursorIsRefusedAfterTheViewerSortChanges`, `TestAFormulaSortKeyPagesWithBlanksLast`, `TestAGroupCursorFromAnotherFoldStateIsRefused`, `TestAGroupedCursorIsRefusedAfterASpecChangeOrASortChange`, `TestAMalformedCursorOfTheRightShapeIsRefused`, `TestInlinePagesAcrossAnInlinedGroup`, `TestRaggedCursorFromAnotherGroupingIsRefused`.

### Values that are not the values of Go

- **Dates.** A field of the type `date` or `autodate` is in milliseconds (UTC) in the rows of `records`. A blank date is `null`. In a result, each text that is a full date and time of PocketBase (`2026-03-01 08:00:00.000Z`) is also in milliseconds. This occurs only in the cells and in the `label` of a row. A `label` is a text, so it has the milliseconds as a text.
- **Dates in a definition.** A date in `specs`, `params` or `options` stays the text of PocketBase. 4 cases have such a full date and time in the filter: the cases of `TestTypedInstantIsNotZoned`, and one case each of `TestDayComparisonsOfADateTimeInTheZone` and `TestTypedDayComparisonsOfADateTimeInTheZone`. The test of the TypeScript engine converts this text to milliseconds.
- **Days.** A day (`2026-03-01`) stays a text, in a row, in a parameter and in a result.
- **Yes and no.** A field of the type `bool` is `true` or `false`.
- **Large whole numbers.** A whole number over 2^53 is `{ "$int": "9007199254740993" }`, because JavaScript cannot hold it. Two tests have such results: `TestAnAmountParamValueIsChecked` and `TestRunTotalsMoneyExactly`.
- **A number that is too large.** One definition has the number `1e400`. `JSON.parse` gives `Infinity` for it.
- **`topics`.** The list has the form of the Go server (`collection/<name>`). The TypeScript engine gives names of collections: compare the names.
- **Left out.** The password and the token key of a user, the creation times of the collections of core, and fields of these collections that are empty in each row.

### The functions of a source

In 457 results the source of the report has a `currency` function, and the case has no answer for it, because the Go engine did not call it. The TypeScript engine can call a function in more cases than Go. The runner of the cases must then make the case fail with a clear text, for example `The engine called currency of zoo.feedings, and the case has no answer`. It must not go on with an empty value, because the result can then be equal by chance.

### Rights

`visible` comes from PocketBase. For each collection and each user, the recorder ran the query of the list route of PocketBase with the list rule of the collection. A collection with no list rule gives no rows. The rule stays in `listRule`, so that you can see why a row is there.

A rule can read a table of grants, for example `zoo_ledger_access`. This table is one of the collections of the fixture. The groups of users are not in the fixture: `visible` already has their effect.

No case has a field mask. The three tests of `fieldmask_test.go` check the registration of a source, and run no report.

### Values that do not change

- `options.today` is `2026-12-15` when the test gave no day. A test that gave a day keeps it.
- The id of a record is a hash of its collection and its number in that collection. The order of the ids is not the order of creation.
- Five loops of the Go tests make records in the order of a Go map, which is random. The patch sorts these loops by key.
- A creation time is 1 April 2026 plus one second for each record of its collection.
- The fuzz test uses the seed that Go gives it. The seed is in the name of the test.

Two recordings gave files with equal bytes.

## The ledger runs

`ledger/fixture.json` has the fixture and the definition of the balance report. `ledger/n60.json`, `n200.json` and `mixed45.json` have eight runs each. `ledger/layout300.json` has the three statements of `BenchmarkLayoutStatement` at 300 lines, and each of its runs has its own `spec`.

`writer` is the name and the arguments of the Go function that writes the lines (`withLedgerLines` in `ledger_scale_test.go`, `withBenchLedger` in `layout_bench_test.go`). The lines are not in the files.

The reader of each run is `ann`. `ann` can read all the lines, the accounts and the entries, because the rule of the three collections asks for a grant in `zoo_ledger_access`, and the row of `ann` there has `can_read: true`. The rule does not look at the values of a line. So the test needs no `visible` for the rows that the writer adds.

- `keys` and `rows` have the packed form of the other files. `columns` has the lists of columns.
- A run has `params`, `options`, `sha256` and `pages`. A page has `Result` and `Cursor`, as in `ledgerCanonical`.
- An id of a record of the fixture is its key in angle brackets, for example `<ann>`. `keys` of the fixture has the id of each key. The dates are days, as texts.
- `Cursor` is the decoded cursor of Go. It is there so that the hash is correct. Do not compare it with a cursor of the TypeScript engine.

`sha256` is the hash of the canonical text of all the pages of a run. The canonical text is `JSON.stringify(pages, null, 1)` with the rows and the columns in their places, and with `\u003cCursor\u003e` for the text `<Cursor>`. The 24 hashes of `n60`, `n200` and `mixed45` are equal to the hashes in `testdata/ledger_scale.golden.json`. The statements have no hash in that file.

## The refused definitions

`refusals.json` has each definition that a Go test gave to `Load` or to `Validate`, and that these refused. `sources` has the sources. A case has these properties:

| Property | Contents |
|---|---|
| `tests` | The names of the Go tests. |
| `sources` | Numbers in `sources`. Only the sources that the definition can reach. |
| `shipped` | The params of each report that a drill can open. |
| `status` | 400: the definition is not valid. 422: it names something that does not exist. |
| `problems` | The code at each path. |
| `spec` | The definition, as the test gave it. |

Not in the file: a text that is not JSON, a definition of more than 8,000 characters, and a source whose collection the app of the test did not have.

`definitions.test.ts` compares the TypeScript checks with it. It has a list of the tests with a difference, each with the reason. Two differences hold for all: a fault of the form has the path of the part, not `spec`, and a cell of a computed row has the path `layout.<i>.cells.<id>`, not `layout.<i>.formula.cells.<id>`.

## Make the files again

The recorder is a patch of the Go tests: `docs/v1/reports-baseline/corpus.patch`. It changes only test files. It applies to the commit `f70f5a8d1251` of the Go code, which is on the `main` branch.

Run these commands in the root directory of this repo. They need Go. The test run takes from 3 to 7 minutes.

```sh
ROOT=$PWD
WORK=$(mktemp -d)
git clone git@github.com:tinycld/tinycld.git "$WORK/go"
git -C "$WORK/go" checkout f70f5a8d1251
git -C "$WORK/go" apply "$ROOT/docs/v1/reports-baseline/corpus.patch"
(cd "$WORK/go/core/server" && REPORTS_CORPUS="$WORK/corpus" go test -p 2 -parallel 4 -count 1 ./reports/ -timeout 30m)
cp -R "$WORK/corpus/." packages/core/server/internal/reports/corpus/
git status --short packages/core/server/internal/reports/corpus
```

`REPORTS_CORPUS` must be an absolute path. With the same patch, the last command shows no change: two runs give equal bytes.

The recorder also writes `$WORK/corpus-report.json`. It has the number of cases for each test file, and each run that was left out with the reason.

`refusals.json` has a second patch, on top of the first one. It also changes `spec.go`, `bind.go` and `shipped.go`: they tell the recorder about each definition, and give the same answers.

```sh
git -C "$WORK/go" apply "$ROOT/docs/v1/reports-baseline/refusals.patch"
(cd "$WORK/go/core/server" && REPORTS_DEFINITIONS="$WORK/definitions.json" go test -p 2 -parallel 4 -count 1 ./reports/ -timeout 30m)
node docs/v1/reports-baseline/refusals.mjs "$WORK/definitions.json" packages/core/server/internal/reports/corpus/refusals.json
```

## Runs that are left out

The tests below made a run that is not in the files. The task in the first column ports that run. Some of these tests also have other runs that are in the files.

| Task | Reason | Tests |
|---|---|---|
| 11 | A fault that the test puts in the engine | `TestAFailedRuleProbeFailsTheRun`, `TestAFailedValuesQueryFailsTheRun` |
| 4 | A number whose written form decides the answer (`1e3`): JSON.parse gives 1000 | `TestAnAmountParamValueIsChecked` |
| 4 | A source, definition, parameter or option of more than 30,000 bytes | `TestCellsManyReadersOfARowWithASmallCell` |
| 6 | A source, definition, parameter or option of more than 30,000 bytes | `TestASelectInAListIsBound`, `TestASelectWithManyOptionsShowsItsLabels` |
| 8 | A source, definition, parameter or option of more than 30,000 bytes | `TestCollapseTakesAtMostTheFoldCapOfKeys`, `TestExpandTakesTheFoldCapOfTheDeepestKeys`, `TestThousandsOfExpandedKeysRun` |
| 7, 11 | A time limit | `TestRunStopsAtTheTimeLimit` |
| 11 | A time limit | `TestARuleProbeIsUnderTheRunTimeLimit`, `TestARunThatFailsEndsItsReadTransaction` |
| 6 | More than 1,000 rows in the fixture | `TestASelectEqualToATextIsServedByTheColumnIndex`, `TestASelectInAListIsPreparedOnceWithoutStatistics`, `TestASelectInAListIsServedByTheColumnIndex` |
| 8 | More than 1,000 rows in the fixture | `TestAGroupedPageHoldsAtMostAThousandRows`, `TestAGroupedRunOfAUnionWithManyOpenGroupsReadsItsRowsOnce`, `TestAGroupedRunOfManyOpenGroupsReadsItsDetailsOnce`, `TestASixThousandGroupReportReturnsEveryGroup`, `TestASixThousandRowGroupedReportPagesToItsEnd`, `TestAnOpenedGroupIsReadByItsLinkIndex` |
| 9 | More than 1,000 rows in the fixture | `TestABalanceShapedReportOverTwoThousandLinesSearchesLinesPerRow` |

These runs are also left out:

- 86 tests and subtests run an old form of the SQL (`legacy.go`). Most of them compare its result with the result of the new form. The new form has a case. Two subtests are different: `no statistics/without the stored-column term the sales are scanned` and `after ANALYZE/without the stored-column term the sales are scanned` of `TestASelectInAListIsServedByTheColumnIndex`. Their new form has no case, because the fixture has more than 1,000 rows. The TypeScript engine has no old form.
- The fuzz test has its first 5 seeds here. Task 10 ports the test with all its seeds.

## Go tests with no case

The files of `core/server/reports` have 1,264 Go tests. Each test is in at least one of these places:

- 685 tests have a case with their name.
- 43 tests have only runs that are equal to a run of another test. See "Tests with an equal run".
- 536 tests have no case. They are in the table below. The task in the first column ports them.

| Task | Go file | Tests |
|---|---|---|
| 4 | `balance_shape_test.go` | `TestABalanceShapedSpecLoadsAndValidates` |
| 4 | `bind_test.go` | `TestValidateAcceptsTheDesignExample`, `TestValidateNamesEveryUnknownReference`, `TestValidateRefusesAnInvalidSpec`, `TestValidateRefusesAFormulaChainThatDoubles`, `TestValidateRefusesADeepFormulaChain`, `TestValidateRefusesAFilterTooLargeWithTheColumnsItReads`, `TestBindRecordsTheNestChain` |
| 4 | `blank_text_test.go` | `TestABlankTextIsCheckedAsAColumnText` |
| 4 | `blankabove_bind_test.go` | `TestBlankAboveIsAcceptedOnAGroupedMoneyColumn`, `TestBlankAboveRefusals`, `TestBlankAboveRefusesAHavingThatReadsTheColumnAboveItsLevel`, `TestBlankAboveRefusesAPercentOfSectionOfTheColumn`, `TestBlankAboveUnknownGroupWinsOverARollup` |
| 4 | `cell_maxwidth_test.go` | All 3: `TestACellMaxWidthLoadsAndIsStoredUnchanged`, `TestACellMaxWidthIsChecked`, `TestACellWithNoMaxWidthIsUnchanged` |
| 4 | `cells_test.go` | `TestCellsRefusals`, `TestCellsManyReadersOfARowWithASmallCell` |
| 4 | `colheading_test.go` | `TestHeadingRefusals` |
| 4 | `currency_reader_test.go` | `TestValidateNeverReadsAFixedCurrency` |
| 4 | `detailblank_test.go` | `TestValidateAcceptsABlankColumn`, `TestValidateRefusesABlankColumn`, `TestValidateRefusesABlankOnASecondNestLevelsFirstColumn`, `TestValidateAcceptsThePivotAndNestShapesWithNoBlank` |
| 4 | `detaillabel_test.go` | `TestADetailNeedsItsLabel`, `TestValidateChecksTheDetailLabel` |
| 4 | `detailopen_test.go` | `TestDetailOpenIsRefusedOnAPivotAndWhenNotText` |
| 4 | `drill_test.go` | `TestADrillValueKeepsItsFormThroughJSON`, `TestLoadRefusesADrillValueWithAnUnknownKey`, `TestAGoodDrillValidates`, `TestADrillIsRefusedWhereItCannotOpen`, `TestADrillIsRefusedOnALevelWhereBlankAboveLeavesTheColumnBlank`, `TestADrillIsRefusedWhereItsPivotOrFormDoesNotFit`, `TestGroupKeyIsRefusedInAGroupLevelWithoutADrill`, `TestAFormulaOfTheWrongTypeIsRefused` |
| 4 | `drillpivot_test.go` | `TestPivotCellsAreRefusedOffTheCellColumn` |
| 4 | `fieldcurrency_test.go` | `TestAmountsOfTwoCurrencyFieldsStillDoNotCombine` |
| 4 | `fill_test.go` | `TestFillIsRefusedWhereItCannotWork` |
| 4 | `formula_test.go` | `TestCompileFormulaRefusesWhatCannotBeComputed` |
| 4 | `having_test.go` | `TestHavingIsRefusedWhereItCannotWork`, `TestValidateChecksAHaving` |
| 4 | `header_test.go` | `TestHeaderLineRefusals` |
| 4 | `heading_test.go` | `TestValidateCallsNeitherHeadingNorFiscalStart` |
| 4 | `hidden_test.go` | `TestHiddenColumnRefusals`, `TestHiddenColumnOpeningCellIsRefused` |
| 4 | `hideempty_test.go` | `TestHideEmptyRefusedOnTheLastLevel`, `TestHideEmptyRefusedOnALayoutsSections` |
| 4 | `labellength_test.go` | `TestALabelLimitCountsCharactersNotBytes` |
| 4 | `lookup_test.go` | `TestALookupIsRefusedWhereItCannotBeRead`, `TestALookupThatReadsAColumnTwiceCountsItTwice`, `TestPickSumNeedsANumberOrAnAmount`, `TestAnOuterLeafIsRefusedOutsideALookup`, `TestAnOuterLeafIsRefusedOnAToManyPath` |
| 4 | `natural_test.go` | `TestTheNaturalFlagsAreChecked` |
| 4 | `nototal_test.go` | `TestLoadRoundTripsNoTotal` |
| 4 | `opening_test.go` | `TestOpeningIsRefusedWhereItCannotShow` |
| 4 | `openinglabel_test.go` | `TestOpeningLabelValueRefusals`, `TestRegressionGuardAHeadingRefusalNamesAHeading` |
| 4 | `optionlabel_test.go` | `TestOptionsLabelFormulaAndOrderRefusals` |
| 4 | `options_test.go` | `TestOptionsFromIsChecked` |
| 4 | `params_test.go` | `TestRangePresetsMatchTheShell`, `TestCalendarYearPresetsIgnoreTheFiscalStart`, `TestCalendarYearPresetsAreParamValuesAndDefaults`, `TestRangePresetsMatchTheSharedCaseFile`, `TestAsOfPresetsMatchTheShell`, `TestResolveParamsTakesPostedThenDefaultThenUnset`, `TestResolveParamsAcceptsValidValues`, `TestResolveParamsRefusesBadValues`, `TestCheckParamDefsRefusesBadDeclarations`, `TestCheckParamDefsRefusesABadHeader`, `TestAChoiceParamWithAHeaderBinds`, `TestCheckParamDefsAcceptsAHeaderOnAMultipleOrSourceChoice`, `TestCheckParamDefsRefusesAHeaderWithNoLabelOnAMultipleOrSourceChoice`, `TestAMultipleSourceChoiceWithAHeaderBinds`, `TestABoundIsRefusedOffADateRange` |
| 4 | `ragged_test.go` | `TestRaggedLevelRefusals` |
| 4 | `record_test.go` | `TestAnOuterLabelCannotReadAnInnerRecord`, `TestARecordLeafIsRefusedWhereItCannotBeRead`, `TestValidateChecksAGroupLabel` |
| 4 | `relation_test.go` | `TestIfOverRelationsNeedsOneTarget`, `TestATotalAcrossAToManyLinkStillEndsWithAField`, `TestALabelFieldIsRefusedWhereItCannotLabel` |
| 4 | `rollup_test.go` | `TestARollupWithRowsTotalsNeedsAGroup`, `TestARollupWithRowsTotalsIsRefusedWithAPivotOrOnALayoutSection`, `TestARollupIsRefusedOnAChildRowOrPivotCellColumn`, `TestARollupIsRefusedOnAColumnAGroupGroupsBy`, `TestTwoGroupsByOneRollupColumnAreRefusedOnce`, `TestARollupMustHaveItsColumnsTypeAndCurrency` |
| 4 | `rows_test.go` | `TestValidateChecksAConditionOnAnUnsetParam`, `TestValidateRefusesADateRangeOutsideItsBetweenSlot`, `TestValidateCompilesAParamWithItsDefault`, `TestAFormulaOperandAcrossAToManyLinkIsRefused`, `TestAnUnknownReferenceInAFilterIsRefused` |
| 4 | `rowstotal_test.go` | `TestRowsTotalIsRefusedWhereItMeansNothing` |
| 4 | `run_test.go` | `TestValidateCompilesTheSpec` |
| 4 | `selectlabel_test.go` | `TestADetailLabelIsRefusedOnAPivot` |
| 4 | `sharedcurrency_test.go` | `TestAmountsOfTwoSourcesDoNotCombineWithNoDeclaration` |
| 4 | `showwhen_test.go` | `TestShowWhenRefusals` |
| 4 | `sortformula_test.go` | `TestASortKeyIsAColumnOrAFormula`, `TestValidateRefusesASortFormulaTooLargeWithTheColumnsItReads` |
| 4 | `spec_test.go` | All 9: `TestUnknownRefIsA422AtThePart`, `TestLoadReadsTheDesignExample`, `TestLoadRefusesWhatIsNotASpec`, `TestLoadResolvesAliasesOnEveryPath`, `TestLoadKeepsLargeIntegers`, `TestAliasPathLeavesKeysAloneBehindAnUnknownLink`, `TestValidateBoundsTheEmptyText`, `TestLoadRoundTripsTheEmptyText`, `TestSpecErrorNamesEveryProblem` |
| 4 | `tone_test.go` | `TestToneRefusals` |
| 4 | `v2_test.go` | `TestAliasesResolveInEveryV2Part`, `TestDisplayLayoutsAreChecked`, `TestAliasesResolveInEveryWalkedPart`, `TestALookupValueWithoutAnAliasIsKept`, `TestAFillWhereResolvesBehindARenamedLink` |
| 4 | `v3_test.go` | All 3: `TestASpecWithEveryV3FieldLoadsAndIsStoredUnchanged`, `TestV3SlotsResolveAliasesAndCountSize`, `TestV3PartsAreValidated` |
| 4 | `v4_test.go` | All 5: `TestASpecWithEveryV4FieldLoadsAndIsStoredUnchanged`, `TestColumnFitIsChecked`, `TestAFigureTakesEveryFit`, `TestLoadReadsOnlyVersion4`, `TestTheEngineLeavesPlacementToTheClient` |
| 4 | `valuecurrency_test.go` | `TestCarriedCurrenciesCombineOnlyWithTheirOwn` |
| 4 | `within_test.go` | `TestWithinRefusals` |
| 4 | `writein_test.go` | `TestAWriteInColumnNeedsNoPathAndNoFormula`, `TestWriteInRefusals`, `TestWriteInRefusalsOfARowWithNoCell`, `TestAColumnWithNothingKeepsItsRefusal` |
| 5 | `alias_test.go` | All 2: `TestAliaserTargetsMatchTheCompiler`, `TestAnExistsWhereIsWalkedUnderAnUnknownSource` |
| 5 | `bucketlabel_test.go` | `TestABucketTypeIsNeverAFieldsType` |
| 5 | `catalog_test.go` | `TestCatalogListsUsableSourcesWithTheirFieldsAndLinks`, `TestCatalogCopiesTheRegistry`, `TestCatalogLeavesOutARefusedSource`, `TestSourcesEndpoint` |
| 5 | `check_test.go` | All 5: `TestCheckSourcesPassesTheZoo`, `TestCheckSourcesRefusesASourceThatDoesNotMatchTheSchema`, `TestCheckSourcesRefusesARuleThatCannotBeBuiltAndEveryLinkToIt`, `TestCheckSourcesRefusesARuleThatBuildsButDoesNotCompile`, `TestCheckSourcesAgainClearsAFixedRefusal` |
| 5 | `fieldmask_test.go` | All 3: `TestASourceFieldOnAMaskedColumnIsRefused`, `TestALinkOnAMaskedRelationIsRefused`, `TestAMaskOnAColumnNoSourceReadsRefusesNothing` |
| 5 | `heading_test.go` | `TestCheckSourcesRefusesAWatchedCollectionItCannotSignal` |
| 5 | `reader_test.go` | All 6: `TestFindViewableRecordFollowsTheViewRule`, `TestFindViewableRecordReturnsARowUnderAPublicViewRule`, `TestFindViewableRecordReadsTheReadersHeaders`, `TestFindViewableRecordReturnsADatabaseFault`, `TestFindViewableRecordReturnsAnErrorForAnUnknownCollection`, `TestFindViewableRecordReturnsAFaultyRulesError` |
| 5 | `registry_test.go` | All 4: `TestRegisterSourceAddsTheIDFieldAndDefaultColumns`, `TestRegisterSourceReplacesTheSameKey`, `TestRegisterSourceRefusesMalformedSources`, `TestCoreRegistersNoSources` |
| 5 | `sharedcurrency_test.go` | `TestCurrencyFieldNamesTheDeclaredField`, `TestRegisterSourceRefusesAMalformedSameCurrency`, `TestCheckSourcesRefusesASameCurrencyThatNamesNoCurrencyField` |
| 5 | `textday_test.go` | `TestCheckSourcesWantsATextColumnForATextDay`, `TestOnlyADateFieldReadsATextDay` |
| 5 | `union_check_test.go` | All 10: `TestRegisterSourceRefusesAMalformedUnion`, `TestRegisterSourceRefusesMalformedKeysInOrder`, `TestRegisterSourceAcceptsValuesOnlyMoneyAndBool`, `TestRegisterSourceCopiesTheParts`, `TestCheckSourcesPassesAUnionAndLinksToAndFromIt`, `TestCheckSourcesRefusesABrokenUnion`, `TestCheckSourcesAcceptsADateAndAnAutodateColumn`, `TestCheckSourcesRefusesAToOneLinkWithNoOwner`, `TestCheckSourcesRefusesLinksIntoABrokenUnion`, `TestCatalogListsAUnionLikeAnySource` |
| 5 | `union_text_link_test.go` | `TestCheckSourcesAcceptsATextIDLinkOnAUnionPart`, `TestCheckSourcesAcceptsARelationAndATextIDLinkInOneUnion`, `TestCheckSourcesRefusesABrokenTextIDLink` |
| 5 | `viewsource_test.go` | `TestSelectOverTextPassesCheckSources`, `TestViewSourcePassesCheckSources`, `TestSelectOverNumberIsStillRefused`, `TestSelectOverSelectRefusesAnOptionTheColumnLacks` |
| 6 | `functions_test.go` | All 9: `TestDivRoundsHalfAwayFromZeroExactly`, `TestDivOverflowIsAnIntegerOverflowError`, `TestPctHasNoFigureWithoutAWhole`, `TestRoundKeepsIntegersAndRoundsReals`, `TestRoundFormulaAgreesWithTheExportRounding`, `TestScaleOutOfRangeIsAnError`, `TestFiscalYearAndPeriod`, `TestAddMonthsHoldsTheMonthEnd`, `TestNaturalInSQLIsNaturalKey` |
| 6 | `jsonlist_test.go` | `TestExpandedKeysWithManyPatternsOfBlanks`, `TestASelectWithManyOptionsShowsItsLabels`, `TestJSONValueReadsBackAsTheBoundValue` |
| 6 | `natural_test.go` | `TestNaturalKeyOrdersDigitRunsAsNumbers`, `TestNaturalTakesOneValue` |
| 6 | `selecteq_test.go` | `TestASelectEqualToATextIsServedByTheColumnIndex` |
| 6 | `selectin_test.go` | `TestASelectInAListIsServedByTheColumnIndex`, `TestASelectInAListIsPreparedOnceWithoutStatistics` |
| 6 | `statement_test.go` | `TestABoundLimitPreparesTheStatementAgain`, `TestSidesPastTheJoinLimitAreJoinedInChunks`, `TestAPocketBaseRuleLikePreparesTheStatementAgain` |
| 6 | `zonerange_test.go` | `TestZoneDayWhereMidnightIsSkipped` |
| 7 | `bounds_test.go` | `TestAFilterOnALinkAndADayBoundsTheBaseTable`, `TestADryCompileOfAFilteredSpecWritesNoBound` |
| 7 | `detailopen_test.go` | `TestOpenPathKeepsOnlyAPathOfThePackage` |
| 7 | `orderedrows_test.go` | `TestRequireOrderedRowsNeedsASort` |
| 7 | `partbounds_test.go` | `TestAPartHoldsOnlyTheBoundsItStores` |
| 7 | `relation_test.go` | `TestALabelFallsBackToTheFirstFieldOfAnyType`, `TestARecordLabelIsComputedOncePerRow` |
| 7 | `rows_test.go` | `TestWHoldsOnlyRowsTheReaderMayList`, `TestAHiddenLinkedRowLeavesEmptyCellsAndKeepsTheRow`, `TestAToOneLinkToASuperuserOnlyCollectionGivesEmptyCellsAndKeepsTheParent`, `TestRequiredLinkDropsRowsWithoutIt`, `TestAToManyTotalCountsOnlyVisibleLinkedRows`, `TestFilterExistsAndNotExists`, `TestExistsLinkRowsTheReaderCannotSeeDoNotMatch`, `TestAFilterOnAnUnsetParamMatchesEveryRow`, `TestAnUnsetParamUnderNotOrNotExistsMatchesEveryRow`, `TestAFilterReadsAFormulaColumnAndAToManyTotal`, `TestRowCompileErrors`, `TestAMultipleChoiceParamInAFilter`, `TestAFormulaColumnIsAGroupKey`, `TestAFilterPathFollowsFourLinksAndNotFive`, `TestExistsWithABlankWhereFieldIsFalseNotNull`, `TestWithDoesNotApplyToAnExistsLink` |
| 7 | `run_test.go` | `TestRunNoticesRenamedFields`, `TestNoticeOnceKeepsTheFirstOfACode` |
| 8 | `aggonce_test.go` | `TestColumnsReadSeesAColumnALookupsValueReads` |
| 8 | `collapse_test.go` | `TestCollapseTakesAtMostTheFoldCapOfKeys` |
| 8 | `cutpage_test.go` | `TestACutWhoseCursorGroupRowIsMissingFailsTheRun` |
| 8 | `groups_test.go` | `TestExpandTakesTheFoldCapOfTheDeepestKeys` |
| 8 | `leafcut_test.go` | `TestAnOpenedGroupIsReadByItsLinkIndex` |
| 8 | `leaforder_test.go` | `TestAGroupedRunOfManyOpenGroupsReadsItsDetailsOnce`, `TestAGroupedRunOfAUnionWithManyOpenGroupsReadsItsRowsOnce` |
| 8 | `pagedgroups_test.go` | `TestASixThousandGroupReportReturnsEveryGroup` |
| 8 | `paging_test.go` | `TestASixThousandRowGroupedReportPagesToItsEnd`, `TestAGroupedPageHoldsAtMostAThousandRows`, `TestAGroupCursorReadsBackWhatItWrote`, `TestAGroupFingerprintChangesWithTheFoldState`, `TestAMalformedGroupCursorIsRefused`, `TestAfterSQLIsTrueOnlyForARowAfterTheValues` |
| 8 | `rowsonce_test.go` | `TestMaterializeSharedMarksADetailStatementsRowsItsCTEsReadTwice`, `TestADetailStatementWithSectionsReadsThePeriodsRowsOnce` |
| 9 | `balance_shape_test.go` | `TestABalanceShapedReportOverTwoThousandLinesSearchesLinesPerRow` |
| 9 | `formula_cases_test.go` | All 3: `TestFormulaCasesCarryFormsWhenTheFormsEngineHasTheOperators`, `TestFormulaCasesNatural`, `TestFormulaCasesTheReportCompiler` |
| 9 | `formula_test.go` | `TestCompileFormulaLimitsDepth`, `TestCompileFormulaTypes`, `TestLiteralsBindAndNeverInline` |
| 9 | `ledger_guard_test.go` | All 3: `TestABalanceShapedReportComputesItsBeginningBalanceOncePerStatement`, `TestACursorPageComputesItsBeginningBalanceOncePerStatement`, `TestARunExplainsNoWholeStatementForItsTopics` |
| 9 | `ledger_scale_test.go` | `TestABalanceShapedReportOverManyAccountsKeepsItsOutput` |
| 9 | `lookupeq_test.go` | `TestKnownLinksWritesEachPartInTwoForms`, `TestALookupOnAKnownLinkSearchesTheLinkAndTheDay` |
| 9 | `lookuphoist_test.go` | All 4: `TestALookupThatReadsARowValueIsNotGroupInvariant`, `TestALookupThatReadsOnlyTheGroupRecordAndParamsIsGroupInvariant`, `TestALeafThatRecordsNoReadIsStillARowRead`, `TestALeafOfAnUnknownKindIsARowRead` |
| 9 | `pagedcells_test.go` | `TestCellsBeforeThePageIsTheOldDetailSelect`, `TestALookupASortKeyReadsStaysBelowThePageCut`, `TestAValueBelowTheCutThatReadsARunningValueKeepsTheWholeSelect` |
| 10 | `drill_test.go` | `TestDrillTargetsFailsOnALookupErrorThatIsNotNoRows`, `TestADrillOnThePivotCellLaysItsPartsOverTheLevels`, `TestGroupKeyAndPivotBoundAreReadOnlyInADrill`, `TestAnAmountCopyKeepsItsCents` |
| 10 | `drillpivot_test.go` | `TestBucketDays` |
| 10 | `layout_cost_test.go` | `TestABalanceSheetShapedLayoutReadsTheLinesRuleOncePerLookup`, `TestABalanceSheetShapedLayoutLookupsMatchTheLines`, `TestReadsLayoutRow`, `TestLayoutCompilesEachEarlierRowCellOnce`, `TestMaterializeSharedMarksRowsReadTwice`, `TestGroupStatementMaterializesTheRowsItReadsTwice`, `TestDetailStatementKeepsTheRowsInline` |
| 10 | `layout_test.go` | `TestLayoutManySectionsReadsEachSectionOnce`, `TestLayoutValidateCountsTheWidestPivot` |
| 10 | `nest_test.go` | `TestANestLevelReadsAnyNumberOfParents` |
| 10 | `periodpivot_test.go` | `TestBucketSeries`, `TestBucketSeriesCountsWithoutBuildingPastTheCap`, `TestBucketSeriesWithNoBuckets` |
| 10 | `pivotorder_test.go` | `TestPivotOrderKeepsTheLabelColumnsFit` |
| 11 | `admit_test.go` | All 4: `TestRun_AdmitRefusesBeforeAnyRead`, `TestAdmitAsksTheOptionSource`, `TestAdmitAsksASourceOnlyAFilterOrFormulaReaches`, `TestEndpoint_AnswersAnAdmitErrorWithItsStatus` |
| 11 | `columncover_test.go` | `TestTheCoverProbePassesOnlyWhenEveryValueIsListed`, `TestHasLeadingIndexNeedsAWholeBinaryIndexOnTheColumn` |
| 11 | `columnrule_test.go` | `TestAFailedValuesQueryFailsTheRun`, `TestAColumnRuleOnNullColumnsReadsTheRulesRows`, `TestAColumnRuleWithRowTermsKeepsTheColumnForm`, `TestARuleOutsideTheColumnShapeKeepsItsForm`, `TestRuleTextParsesBack` |
| 11 | `currency_reader_test.go` | `TestParamOptionsReadAFixedCurrencyOnceForTheirReader` |
| 11 | `endpoint_saved_test.go` | All 6: `TestASavedReportRunsAsItsReader`, `TestASavedRunTheCallerCannotViewIs403`, `TestASavedRunWhoseRuleFailsIs500`, `TestASavedRunBody`, `TestASavedReportNamesWhatIsMissing`, `TestASavedRunWritesNothing` |
| 11 | `endpoint_test.go` | All 8: `TestRunEndpoint`, `TestRunEndpointRefusesASuperuser`, `TestRunEndpointErrors`, `TestRunEndpointLeaksNoSQL`, `TestRunEndpointInternalErrorLeaksNoSQL`, `TestServeRefusesABrokenSourceBeforeAnyRun`, `TestARunTheClientLeftIsNotAServerError`, `TestRuleHeadersReadLikePocketBase` |
| 11 | `grouporder_test.go` | All 8: `TestGroupOrderOrdersTheGroupsAndTheOptions`, `TestGroupOrderHoldsForTheGroupsOfASearch`, `TestGroupedOptionsPageInGroupOrder`, `TestGroupOrderDeclaredThroughALink`, `TestGroupOrderRefusals`, `TestGroupOrderPathResolvesAliases`, `TestGroupOrderDeclaredPagesOverALongOptionList`, `TestGroupOrderConstants` |
| 11 | `heading_test.go` | `TestParamOptionsReadTheFiscalStartOnceForTheirReader` |
| 11 | `linkkey_reader_test.go` | `TestParamOptionsReadALinkKeyWithoutAJoin` |
| 11 | `natural_test.go` | `TestNaturalOptionsOrderByTheNaturalKeyOfTheLabel` |
| 11 | `open_test.go` | `TestOpenOptionsDecodeEmptyExpandAsAChoice` |
| 11 | `optionlabel_test.go` | `TestOptionsLabelFormulaLabelsTheOptions`, `TestOptionsOrderPathOrdersTheOptions`, `TestOptionsOrderPathOrdersInsideGroups`, `TestOptionsOrderAndLabelFormulaResolveAliases` |
| 11 | `options_test.go` | `TestOptionsSelectReadsUnderTheReadersRules`, `TestOptionLabelsShowRecordsAndSelectOptions`, `TestOptionsFromPathsResolveAliases`, `TestParamOptionsReadOnlyRowsTheReaderMayList`, `TestParamOptionsPageByLabel`, `TestParamOptionGroupsShowLabels`, `TestParamOptionsWhereAndRefusals`, `TestParamOptionsEndpoint`, `TestParamOptionsSearchFoldsUnicodeCase`, `TestParamOptionsPageSplitsADuplicateLabel`, `TestParamOptionGroupsSayWhenCut`, `TestParamOptionGroupsKeepTheSetGroupAndMergeHiddenLinks`, `TestParamOptionGroupsOfTypedFields`, `TestParamOptionAmountGroupsKeepTheirCurrency`, `TestParamOptionLabelsOfTypedFields` |
| 11 | `query_rule_test.go` | `TestRun_RulesReadTheQueryString` |
| 11 | `reads_test.go` | `TestAnOptionsReadNamesTheCollectionsItReadRowsFrom`, `TestAFailedOptionsReadNamesWhatItRead`, `TestARunPastItsRowsNamesWhatItRead` |
| 11 | `readtx_test.go` | `TestARunThatFailsEndsItsReadTransaction` |
| 11 | `relation_test.go` | `TestALabelNeverReadsARecordTheReaderCannotSee` |
| 11 | `ruleonce_test.go` | `TestEveryRuleKindReadsTheListAPIsRows`, `TestARuleOneAnswerServesLeavesTheStatement`, `TestAProbeKeyHoldsItsValues`, `TestAFailedRuleProbeFailsTheRun`, `TestARuleProbeIsUnderTheRunTimeLimit`, `TestNamesTable`, `TestParamOptionsUnderAnAnsweredRule`, `TestABalanceSheetShapedStatementHoldsNoRule` |
| 11 | `rules_test.go` | `TestRuleSelectMatchesTheListAPI`, `TestRuleSelectReadsTheReadersOwnAuthFields`, `TestMergeParamsRefusesAConflict`, `TestRuleSelectOfANullRuleIsEmpty`, `TestTwoRuleCTEsShareOneStatement`, `TestARuleThatReadsNoRowIsOneFilter`, `TestARuleThatReadsItsRowKeepsItsForm`, `TestAGrantRuleMatchesTheListAPI`, `TestARuleOverEveryJoinedRowMatchesTheListAPI` |
| 11 | `run_test.go` | `TestRunNeedsAReader` |
| 11 | `savedtopics_test.go` | All 5: `TestASavedRunNamesItsOwnReportAndShareRows`, `TestASavedRunHearsNoOtherReportOrReader`, `TestReaderSharesTopicTakesOnlyRecordIDs`, `TestASavedRunHearsItsReportAndItsReadersShares`, `TestASavedRunHearsItsReportUnpublished` |
| 11 | `union_run_test.go` | `TestAParamListsItsOptionsFromAUnion` |
| 11 | `zoneoptions_test.go` | All 3: `TestParamOptionsReadInTheReadersZone`, `TestParamOptionsTypedDayReadsInTheReadersZone`, `TestParamOptionsEndpointTakesTimeZone` |
| 11 | `zonerange_test.go` | `TestTodayIsTheReadersDay`, `TestRunEndpointTakesTimeZone` |
| 12 | `saved_rules_test.go` | `TestReportRulesListAndView`, `TestReportRulesGuestShareAndDisabledOwner`, `TestReportRulesCreate`, `TestReportRulesUpdate`, `TestReportRulesDelete`, `TestShareRulesCreateAndDelete`, `TestShareRulesList`, `TestReportRulesGuardGrantRows` |
| 12 | `saved_test.go` | All 8: `TestOnlyAnAdminPublishes`, `TestTheServerOwnsItsFields`, `TestASpecIsCheckedAndSavedLoaded`, `TestABrokenReportCanBeRenamedNotSavedBroken`, `TestAnUnloadableStoredSpecCanBeRenamed`, `TestAnUnloadableStoredSpecCanBeRenamedWithItsSpec`, `TestSavedReportCaps`, `TestASuperuserIsNotGuarded` |
| 12 | `shares_test.go` | All 6: `TestAShareNamesOneUserOrOneGroupNotTheOwner`, `TestAShareChangesOnlyItsRole`, `TestAGroupShareFollowsTheGroup`, `TestDeletingAReportDeletesItsShares`, `TestTheShareCapAnswers400`, `TestAShareCheckFaultAnswers500` |
| 13 | `broken_test.go` | All 10: `TestCheckSavedMarksBrokenReports`, `TestAnEngineFaultIsNotTheSpecs`, `TestCheckSavedWithoutTheCollection`, `TestCheckSavedReadsInBatches`, `TestABrokenMarkIsBounded`, `TestAMarkFitsTheColumnWhateverTheSpecQuotes`, `TestAProblemMessageIsCutWhole`, `TestAMarkPastTheColumnIsSummarized`, `TestAFailedCheckSignalsTheMarksItWrote`, `TestBrokenReportsAreLoggedAtStart` |
| 13 | `command_test.go` | All 3: `TestReportsValidateListsBrokenReportsWithTheirOwner`, `TestReportsValidateTakesNoArguments`, `TestReportsValidateFailsOnARefusedSource` |
| 13 | `drill_test.go` | `TestAShippedReportWithADrillReconciles`, `TestTheFirstAdminShipsAShippedReportWithADrill` |
| 13 | `live_test.go` | `TestTheRunEndpointMarksAManualRun`, `TestAUserCannotClaimALiveShippedKey` |
| 13 | `shipped_test.go` | All 7: `TestRegisterShippedRefusesAMalformedReport`, `TestAShippedReportWaitsForTheFirstAdmin`, `TestTheFirstAdminIsTheOldestOwner`, `TestANewerRevisionReplacesTheShippedSpec`, `TestABadShippedSpecDoesNotStopTheOthers`, `TestAShippedReportIsUnpublishedNotDeleted`, `TestAnUnpublishedShippedReportIsNeverPublished` |
| 14 | `blank_text_test.go` | `TestTheCSVWritesTheBlankText`, `TestTheCSVLabelsAFirstColumnBlankWithItsText`, `TestTheXLSXWritesTheBlankText`, `TestThePDFPrintsTheBlankText` |
| 14 | `export_audit_schema_test.go` | `TestAuditLogsAcceptTheReportActions` |
| 14 | `export_csv_test.go` | All 8: `TestCSVHoldsTheWholeGroupedReport`, `TestCSVFollowsTheReadersSort`, `TestCSVQuotesByRFC4180`, `TestCSVGuardsFormulaText`, `TestCSVGuardByTable`, `TestCSVNamesTheCurrencyOfAMixedColumn`, `TestCSVWritesAWriteInCellEmptyAndNoTone`, `TestCSVOfAnEmptyReportIsItsHeadingLine` |
| 14 | `export_format_test.go` | All 10: `TestExportFormatterCellsMatchTheClient`, `TestExportFormatterRowLabelsMatchTheClient`, `TestExportFormatterHeadingsMatchTheClient`, `TestExportFormatterPeriodWordsMatchTheClient`, `TestExportFormatterZoneLinesMatchTheClient`, `TestExportEmptyTextMatchesTheClient`, `TestExportFormatterParamsLineMatchesTheClient`, `TestExportFormatterParamsLineJoinsEveryParamButThePeriod`, `TestExportFormatterMoneyHalfCentStoredUnderItRoundsUp`, `TestExportFormatterRawCells` |
| 14 | `export_grouponly_test.go` | `TestExportRows_GroupOnlyCases` |
| 14 | `export_name_test.go` | All 2: `TestExportFileNameMatchesTheSharedCases`, `TestExportFileNameIsAlwaysSafe` |
| 14 | `export_onepage_test.go` | All 7: `TestExportReadsAGroupedReportInOnePage`, `TestExportOfAGroupedReportStopsAtTheFormatsLimit`, `TestExportOfAGroupedPDFStopsAtTheFormatsLimit`, `TestExportReadsAFlatReportInOnePage`, `TestExportPastTheStatementLimitIsATimeout`, `TestPageLimit`, `TestTheRunEndpointKeepsMaxPage` |
| 14 | `export_pdf_layout_test.go` | All 4: `TestPDFLayoutByTable`, `TestPDFLayoutMeasuresTheLabelColumnAtEachSize`, `TestPDFLayoutSplitsColumnsIntoSets`, `TestPDFLayoutGivesAnOverwideColumnItsOwnSet` |
| 14 | `export_pdf_test.go` | All 19: `TestPDFHTMLShowsTheLogoWhenSet`, `TestPDFHTMLHeaderOrder`, `TestPDFHTMLUsesAValidBrandColor`, `TestPDFHTMLZoneAndThousandsLines`, `TestPDFHTMLParamsLineAndNotices`, `TestPDFHTMLRowWeightsAndRules`, `TestPDFHTMLCellsReadAsOnScreen`, `TestPDFHTMLHasNoLinksAndEscapesText`, `TestPDFHTMLPageOrientation`, `TestPDFHTMLGivesTheLabelColumnItsWidth`, `TestPDFRepeatsHeadingsAndPageTextOnEveryPage`, `TestPDFContinuesWideColumnsOnPagesWithTheLabelColumn`, `TestPDFOfAnEmptyReport`, `TestPDFOfAnEmptyReportPrintsItsOwnEmptyText`, `TestPDFKeepsTheReadersFolds`, `TestPDFFollowsTheReadersSort`, `TestPDFHTMLDrawsTonesAndWriteInCells`, `TestPDFLeavesOutAColumnTheViewLeavesOut`, `TestPDFLeavesOutHiddenColumns` |
| 14 | `export_sample_test.go` | `TestWriteExportSamples` |
| 14 | `export_test.go` | All 15: `TestExportAnswersTheReadersCSV`, `TestExportRefusesWhoCannotExport`, `TestExportReadsItsBodyStrictly`, `TestExportRefusesMoreRowsThanTheFormatHolds`, `TestExportReadsAPivotPastTheEngineCap`, `TestExportReadsEveryPage`, `TestExportStopsAtTheTimeLimit`, `TestExportWritesOneAuditRowPerDownload`, `TestExportAnswersAnExcelFile`, `TestExportAnswersAPDFFile`, `TestExportRefusesEachFormatPastItsLimit`, `TestExportAuditsEveryFormat`, `TestExportPastItsDeadlineInTheWriterIsATimeout`, `TestCSVExportReadsNoParamLabels`, `TestExportWithoutItsAuditRowSendsNoFile` |
| 14 | `export_xlsx_test.go` | All 11: `TestXLSXHoldsTheWholeGroupedReport`, `TestXLSXNamesItsSheetAfterTheTitle`, `TestXLSXDoesNotNameItsSheetHistory`, `TestXLSXTypesEveryCell`, `TestXLSXStylesRowsByKind`, `TestXLSXNamesTheCurrencyOfAMixedColumn`, `TestXLSXFitsColumnWidths`, `TestXLSXOfAnEmptyReport`, `TestXLSXWritesAWriteInCellEmptyAndNoTone`, `TestXLSXLeavesOutAColumnTheViewLeavesOut`, `TestXLSXOfAnEmptyReportPrintsItsOwnEmptyText` |
| 14 | `exportearlycap_test.go` | `TestAnExportPastTheCapRefusesBeforeTheDetailStatement`, `TestAnExportAtTheCapStillExports` |
| 14 | `header_test.go` | `TestHeaderLinesInExports` |
| 14 | `natural_test.go` | `TestTheCSVKeepsANaturalHeadingSort` |
| 14 | `nototal_test.go` | `TestExportsOfANoTotalReport` |
| 14 | `percent_scale_test.go` | `TestFormatReportPercentPlaces` |
| 14 | `showwhen_test.go` | `TestTheCSVOfAViewLeavesOutTheShowWhenColumn` |
| 15 | `export_email_test.go` | `TestEmailSendsTheFileAsOneMessage`, `TestEmailAttachesTheChosenFormat`, `TestEmailRefusesABadForm`, `TestEmailRefusesAFileTooLargeToEmail`, `TestEmailLimitsSendsPerUser`, `TestEmailKeepsTheDownloadLimits`, `TestEmailRefusesWhoCannotSend`, `TestEmailStatusSaysWhetherTheServerCanSend`, `TestEmailThatCannotBeSentIsAServerError` |
| 16 | `catalog_test.go` | `TestSourcesEndpointIsNotOpenToOAuthTokens` |
| 16 | `export_email_test.go` | `TestEmailRoutesRefuseAnOAuthToken` |
| 16 | `offboard_test.go` | All 7: `TestOffboardReassignMovesEveryReport`, `TestOffboardDeleteKeepsPublishedReports`, `TestOffboardKeepMovesOnlyPublishedReports`, `TestOffboardWithNoHeirIsRefused`, `TestOffboardRemovesAMembersDerivedRow`, `TestOffboardMovesAnUnpublishedShippedReport`, `TestOffboardWithoutReportsCollectionDoesNothing` |
| 16 | `options_test.go` | `TestParamOptionsRefuseAnOAuthTokenThroughTheMiddleware` |
| 16 | `saved_rules_test.go` | `TestSavedReportsAreReadOnlyForOAuthTokens` |
| 16 | `token_test.go` | All 9: `TestRunHoldsAnOAuthTokenToItsScopes`, `TestRunRefusesATokenBeforeItSaysAnAmountIsTooLarge`, `TestRunRefusesADraftSpecToAnOAuthToken`, `TestRunHoldsAParamsSourceToTheScopes`, `TestATokenListsAndRunsASavedReport`, `TestExportHoldsAnOAuthTokenToItsScopes`, `TestExportHoldsThePickLabelsToTheScopes`, `TestExportRefusesATokenBeforeItSaysTooManyRows`, `TestTheOtherReportRoutesStayClosedToAToken` |

## Tests with an equal run

Each run of these tests is equal to a run of another test: the same fixture, reader, input and answer. The files keep it one time, with the name of the other test. A test with a number in the first column also checks something that is not in a result, and that task ports it.

| Task | Go file | Test | The case with the equal run |
|---|---|---|---|
|  | `balance_shape_test.go` | `TestABalanceShapedReportRunsBalancesByNormalSide` | `formulas.json`: `TestABalanceShapedReportHoistsItsOpeningLookupOnce #3` |
|  | `balance_shape_test.go` | `TestABalanceShapedReportShowsQuietActiveGroupsOnAll` | `formulas.json`: `TestABalanceShapedReportCutAtAPageSeamGoesOnOnTheNextPage #11` |
|  | `blank_text_test.go` | `TestARunGivesTheBlankTextBesideTheNullValue` | `flat.json`: `TestABlankTextChangesOnlyTheBlankCells` |
|  | `blankabove_test.go` | `TestBlankAboveTheFirstLevelBlanksOnlyTheTotal` | `formulas.json`: `TestBlankAboveMarksTheResultColumn` |
| 11 | `columncover_test.go` | `TestAColumnRuleWithNoIndexOnItsColumnKeepsTheJoin` | `flat.json`: `TestAColumnRuleThatShowsEveryRowReadsTheStoredKey #2` |
|  | `detaillabel_test.go` | `TestNestedChildRowsNameTheirLabelColumn` | `nest.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/nested_children #5` |
|  | `drillpivot_test.go` | `TestAPivotCellOfABlankDateHasNoDrill` | `drill.json`: `TestABlankPivotBoundIsBound` |
| 8 | `fill_test.go` | `TestFillAddsRecordsWithNoRows` | `formulas.json`: `TestAFillKeysetLoopsOverItsParentRowsFirst/one_level_with_a_where` |
| 8 | `fill_test.go` | `TestFillComputesNothingUnderAFoldedAncestor` | `groups.json`: `TestAFillKeysetLoopsOverItsParentRowsFirst/three_levels_of_fill` |
| 8 | `fill_test.go` | `TestFillComputesOnlyUnderExpandedParents` | `formulas.json`: `TestAFillKeysetLoopsOverItsParentRowsFirst/two_levels,_the_deeper_where_reads_its_parent` |
|  | `grouponly_test.go` | `TestGroupOnly_FigureBlankColumnStaysOnSubtotalRows` | `formulas.json`: `TestABlankColumnLeavesEveryOtherCell` |
|  | `grouponly_test.go` | `TestGroupOnly_SubtotalRowDropsCells` | `formulas.json`: `TestGroupOnly_ColumnFlag` |
|  | `grouponly_test.go` | `TestGroupOnly_TotalRow` | `formulas.json`: `TestGroupOnly_ColumnFlag` |
|  | `groups_test.go` | `TestGroupByAMonthBucket` | `groups.json`: `TestABucketLabelFormulaSpellsTheBucketsKey #6` |
| 4 | `header_test.go` | `TestSpecWithoutHeaderIsUnchanged` | `flat.json`: `TestALiveRequestKeepsItsTopics`, `TestRunGivesAHeaderLineForTheChosenOption #2` |
| 8 | `leaforder_test.go` | `TestTheDetailStatementComputesItsOpenGroupsOnce` | `groups.json`: `TestAGroupedDetailStatementOfACollectionFindsItsGroupByAnIndex`; `layout.json`: `TestLayoutSectionsAndComputedRows` |
| 8 | `leafrows_test.go` | `TestAMovedGroupIsReadOverTheGroupsAPageCanReach` | `formulas.json`: `TestACursorInAGroupThatMovedLaterSkipsAndRepeatsNothing`, `TestACursorInAGroupThatMovedLaterSkipsAndRepeatsNothing #3`, `TestACursorInAGroupThatMovedLaterSkipsAndRepeatsNothing #4`, `TestACursorInAGroupThatMovedLaterSkipsAndRepeatsNothing #5` and 1 more |
| 9 | `lookup_test.go` | `TestALookupOnADetailRowIsComputedOnce` | `formulas.json`: `TestAFormulaOverAMixedSumLookupHasNoValue #15`, `TestAFormulaOverAMixedSumLookupHasNoValue #16` |
| 9 | `lookup_test.go` | `TestAnOuterLeafInANestedLookupReadsTheReportRow` | `formulas.json`: `TestAnOuterLeafCorrelatesALookupToItsRow` |
|  | `nest_test.go` | `TestNestedChildRowsHangUnderTheirParent` | `nest.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/nested_children #5` |
|  | `nest_test.go` | `TestNestedRowsStopAtTheRowCap` | `nest.json`: `TestNestedRowsKeepTheLowestParentsAtTheRowCap` |
|  | `noticeparts_test.go` | `TestANoticeOfOneSentenceGivesNoParts` | `formulas.json`: `TestABlankMixedSumLookupCellCarriesNoCurrency` |
| 9 | `pagedcells_test.go` | `TestARowsOwnLookupsAreComputedForThePagesRows` | `formulas.json`: `TestAHoistedValueTheCellsReadSeveralTimesIsComputedOnce` |
| 9 | `pagedcells_test.go` | `TestGroupsWithChildRowsComputeTheirCellsForThePage` | `nest.json`: `TestCellsComputedForThePageKeepTheResult/groups_with_child_rows`, `TestCellsComputedForThePageKeepTheResult/groups_with_child_rows #2` |
| 7 | `partbounds_test.go` | `TestAFilterOnAUnionSearchesEachPart` | `flat.json`: `TestABoundedUnionSendsNoUnionCTE` |
| 7 | `partbounds_test.go` | `TestPartBoundsKeepTheTopics` | `flat.json`: `TestABoundedUnionSendsNoUnionCTE` |
| 14 | `percent_scale_test.go` | `TestPercentExportsPrintTheScale` | `formulas.json`: `TestAPercentBindsItsScale` |
|  | `pivot_test.go` | `TestPivotSplitsTheCellByValue` | `pivot.json`: `TestABucketedPivotColumnCarriesItsBucketType/month` |
|  | `ragged_test.go` | `TestRaggedPagesEqualTheWholeRun` | `groups.json`: `TestRaggedCursorFromAnotherGroupingIsRefused`, `TestRaggedGroupRowsPageAtEveryLimit #34`, `TestRaggedGroupRowsPageAtEveryLimit #35`, `TestRaggedGroupRowsPageAtEveryLimit #36` and 18 more |
|  | `result_extras_test.go` | `TestARunWithoutParamsEchoesAnEmptyList` | `flat.json`: `TestALiveRequestKeepsItsTopics` |
|  | `rowstotal_test.go` | `TestManyRecomputeTotalsOverOneParentUnderAHaving` | `groups.json`: `TestEveryReportStatementIsPreparedOnce #3` |
|  | `rules_test.go` | `TestARunThroughAGrantRuleKeepsItsTopics` | `flat.json`: `TestALinkToARuleThatReadsNoRowSearchesByKey`, `TestARuleAnswerBelongsToOneRunAndOneReader #3` |
|  | `run_test.go` | `TestRunReportsAnAmountTooLarge` | `flat.json`: `TestAFailedRunNamesWhatItRead` |
| 7, 11 | `run_test.go` | `TestRunStopsAtTheTimeLimit` | `flat.json`: `TestALiveRequestKeepsItsTopics` |
|  | `run_test.go` | `TestRunWithNoHeaderGivesAnEmptyListNeverNull` | `flat.json`: `TestALiveRequestKeepsItsTopics` |
|  | `run_test.go` | `TestTheRowCapNoticeIsGivenOnce` | `pivot.json`: `TestAPivotAndALayoutStillStopAtTheRowCap #2` |
|  | `sectionpercent_test.go` | `TestPercentOfSectionReadsTheTotalWhenTheSectionIsFolded` | `layout.json`: `TestPercentOfSectionIsAPercentColumn`, `TestPercentOfSectionOnEveryRow` |
| 6 | `statement_test.go` | `TestToManyTotalsOfOneParentRowShareOneCTEPerLevel` | `groups.json`: `TestEveryReportStatementIsPreparedOnce #3`; `layout.json`: `TestHelperColumnsOnlyForColumnsThatHaveThem #3` |
|  | `union_run_test.go` | `TestAUnionRunNamesEveryPartsTopic` | `flat.json`: `TestAUnionRunNamesEveryPartsCollection` |
|  | `union_run_test.go` | `TestAUnionRunReadsTheRowsOfEveryPart` | `flat.json`: `TestAUnionRunNamesEveryPartsCollection` |
|  | `viewsort_test.go` | `TestARunningValueIsNotAViewerSortKey` | `formulas.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/a_running_value #4` |
|  | `viewsort_test.go` | `TestResultColumnsSayWhichSort` | `formulas.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/a_running_value #5`; `nest.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/nested_children #5`; `pivot.json`: `TestABucketedPivotColumnCarriesItsBucketType/month` |
|  | `viewsort_test.go` | `TestRunningValuesKeepTheSpecsOrderUnderAViewerSort` | `formulas.json`: `TestAColumnIsSortableExactlyWhenTheRunAcceptsItsSort/a_running_value #3` |

## Tests with a case that check more than the result

These tests have a case, or an equal run. They also check something that is not in the result. The task in the first column ports that part.

A result has `topics`, so a test that only looks at the topics is not here. A test that compares the result with the result of the old SQL form is not here.

| Task | Go file | Tests | What they also check |
|---|---|---|---|
| 4 | `groups_test.go` | `TestAFormulaRefusesToCombineCurrencies` | `Validate` gives the same answer without a run |
| 4 | `header_test.go` | `TestSpecWithoutHeaderIsUnchanged` | The stored definition is the posted one, and has no part that was not posted |
| 4 | `inline_test.go` | `TestInlineRefusals` | `Validate` gives the same answer without a run |
| 4 | `layout_test.go` | `TestLayoutErrors`, `TestLayoutRefusesBadSectionKeys` | `Validate` gives the same answer without a run |
| 4 | `muted_test.go` | `TestMutedRefusals` | `Validate` gives the same answer without a run |
| 4 | `periodstatement_test.go` | `TestAFictionalProfitAndLossByMonthRunsOnTheMergedEngine` | `Validate` gives the same answer without a run |
| 4 | `relation_test.go` | `TestAPivotOverALinkChoosesItsLabelField`, `TestALinkColumnShowsTheChosenLabelField` | `Validate` gives the same answer without a run |
| 4 | `relation_test.go` | `TestALabelFieldFollowsItsAlias` | The load replaces an old name (an alias) |
| 4 | `sectionpercent_test.go` | `TestAReaderOfARefusedPercentColumnNeverRuns`, `TestPercentOfSectionIsAPercentColumn` | `Validate` gives the same answer without a run |
| 4 | `showwhen_test.go` | `TestALayoutMayPlaceAShowWhenColumn` | `Validate` gives the same answer without a run |
| 4 | `sortformula_test.go` | `TestASortFormulaMayLookUp` | `Validate` gives the same answer without a run |
| 4 | `v2_test.go` | `TestASpecWithEveryV2PartIsKeptWhole` | The stored definition is the posted one, and has no part that was not posted |
| 4 | `within_test.go` | `TestWithinRowMayReadASectionWhoseWithinRowReadsItsOwn` | `Validate` gives the same answer without a run |
| 5 | `apps_test.go` | `TestARefusalBelongsToTheAppThatWasChecked` | The check of the sources accepts or refuses them |
| 5 | `sharedcurrency_test.go` | `TestAmountsOfTwoSourcesThatShareACurrencyCombine` | The check of the sources accepts or refuses them |
| 5 | `union_run_test.go` | `TestAUnionOfPartsWithLiteralRulesRuns` | The check of the sources accepts or refuses them |
| 5 | `union_shape_test.go` | `TestATwoUnionReportTotalsOnlyTheUnblankedColumnAboveTheInnerLevel` | The check of the sources accepts or refuses them |
| 6 | `zonerange_test.go` | `TestDateColumnIgnoresTheZone`, `TestTypedDayAgainstADateColumnIgnoresTheZone`, `TestTypedDayBetweenAgainstADateColumnIgnoresTheZone`, `TestTypedDayWithNoZoneIsUTC`, `TestTypedInstantIsNotZoned`, `TestZoneUnknownOrLocalIsUTC` | The time zone does not change the statements |
| 7 | `detailopen_test.go` | `TestDetailOpenDropsABadPathAndLogsOncePerRun` | The log has one line for each run |
| 7 | `heading_test.go` | `TestARunReadsHeadingAndFiscalStartOnceForItsReader` | The heading and the fiscal start are read one time, for the reader |
| 7, 11 | `run_test.go` | `TestRunStopsAtTheTimeLimit` | The run stops at the time limit, and the route gives the error |
| 7 | `union_plan_test.go` | `TestUnionPartBlankKeyKeepsPartIndexes`, `TestUnionPartBlankJSONKeyKeepsPartIndexes` | The query plan uses the index of each part |
| 8 | `onetotal_test.go` | `TestAPagedRunReadsItsGroupsAndTotalInOneStatement` | The number of statements, and what each one reads |
| 8 | `pagedgroups_test.go` | `TestAGroupedRunReadsItsTotalWithItsPage`, `TestAPagedGroupRunSendsOnePageStatementWithItsTotal`, `TestAPivotAndALayoutKeepOneGroupStatement`, `TestThePageAndTotalStatementsComputeNoDetailSortKey` | The number of statements, and what each one reads |
| 8 | `run_test.go` | `TestGroupKeysCompareByType` | The text "1" and the number 1 are two group keys |
| 9 | `boundvalues_test.go` | `TestAPercentBindsItsScale`, `TestStartOfMonthBindsItsDay` | The value is bound and not in the text of the statement |
| 9 | `mixedcondition_test.go` | `TestABalanceShapedReportHoistsItsOpeningLookupOnce` | The number of lookups in the statement |
| 10 | `boundvalues_test.go` | `TestABlankPivotBoundIsBound` | The value is bound and not in the text of the statement |
| 10 | `cells_test.go` | `TestCellsChainOfRowsChecksEachRowOnce` | Each earlier row is checked one time: the number of compiled parts |
| 10 | `layout_test.go` | `TestLayoutRefusesAHugeExpansion`, `TestLayoutRefusesAWideExpansion` | The refusal comes in less than 2 s |
| 11 | `columncover_test.go` | `TestAColumnRuleThatShowsEveryRowReadsTheStoredKey`, `TestAColumnRuleWithNoIndexOnItsColumnKeepsTheJoin` | The form of the rule in the statement, and the query plan |
| 11 | `columnrule_test.go` | `TestAColumnRuleKeepsTheTablesIndexes`, `TestAColumnRulesValuesAreAskedOnceAndBound`, `TestALongValuesListKeepsTheRuleInTheStatement` | The form of the rule in the statement, and the query plan |
| 11 | `columnrule_test.go` | `TestAColumnRuleReadsTheListAPIsRows` | The form of the rule and of the query of its values |
| 11 | `readtx_test.go` | `TestARunReadsOneSnapshot`, `TestARunInATransactionReadsThatTransaction` | The run reads one snapshot, or the transaction that calls it |
| 11 | `rules_test.go` | `TestALinkToARuleThatReadsNoRowSearchesByKey` | The form of the rule in the statement, and the query plan |
| 14 | `exportearlycap_test.go` | `TestAnExportAtTheCapIsNeverRefusedFromTheGroupCounts` | The exported file |
| 14 | `inline_test.go` | `TestInlineExport` | The exported file |
| 14 | `muted_test.go` | `TestMutedExportIgnoresIt` | The exported file |
| 14 | `natural_test.go` | `TestASortByTheNaturalKeyOrdersTheRowsAndTheCSV` | The exported file |
| 14 | `openinglabel_test.go` | `TestAnOpeningLabelNamesATextOrAComputedValue`, `TestAnOpeningLabelNamesTheMonthOfADayParam`, `TestAnOpeningLabelValueByBucket`, `TestAnOpeningLabelWithNoValueLeavesTheTokenOut` | The label in an exported file |
| 14 | `percent_scale_test.go` | `TestPercentExportsPrintTheScale` | The exported file |
| 16 | `token_reads_test.go` | `TestClosedToScopes` | The collections that are not in the scopes of a token |

## Tests of the speed techniques

A case has the result of a run. It does not have the number of reads or the plan of the query. So the task in the first column ports each test of these files, also when the test has a case. The files are those of the table "Speed techniques" of the plan.

| Task | Go file | Tests |
|---|---|---|
| 5, 11, 13 | `live_test.go` | `TestARunOverANotLiveSourceIsManual`, `TestALiveRequestKeepsItsTopics`, `TestTheRunEndpointMarksAManualRun`, `TestAUserCannotClaimALiveShippedKey`, `TestARuleThatReadsANotLiveSourceMakesTheRunManual` |
| 6 | `selecteq_test.go` | `TestASelectEqualToATextIsServedByTheColumnIndex`, `TestASelectEqualToATextKeepsItsResult`, `TestASelectEqualToATextIsBound` |
| 6 | `selectin_test.go` | `TestASelectInAListIsServedByTheColumnIndex`, `TestASelectInAListKeepsItsResult`, `TestASelectInAListOnOtherSourcesKeepsItsResult`, `TestASelectInAListIsBound`, `TestASelectInAListIsPreparedOnceWithoutStatistics` |
| 6 | `statement_test.go` | `TestABoundLimitPreparesTheStatementAgain`, `TestToManyTotalsOfOneParentRowShareOneCTEPerLevel`, `TestSidesPastTheJoinLimitAreJoinedInChunks`, `TestHelperColumnsOnlyForColumnsThatHaveThem`, `TestEveryReportStatementIsPreparedOnce`, `TestAPocketBaseRuleLikePreparesTheStatementAgain` |
| 7 | `bounds_test.go` | `TestAFilterOnALinkAndADayBoundsTheBaseTable`, `TestFilterBoundsKeepTheResult`, `TestFilterBoundsKeepADayWithATimeAndLeaveTheFilterToDecide`, `TestFilterBoundsLeaveAMultiSelectLinkAlone`, `TestADryCompileOfAFilteredSpecWritesNoBound`, `TestFilterBoundsStayOutOfAUnionsWhere` |
| 7, 11 | `currency_reader_test.go` | `TestAFixedCurrencyShowsOnlyWhatTheReaderMayView`, `TestAFixedCurrencyInLabelsAndPivotsFollowsTheReader`, `TestAnAmountFloorComparesInTheReadersFixedCurrency`, `TestARunReadsAFixedCurrencyOnceForItsReader`, `TestParamOptionsReadAFixedCurrencyOnceForTheirReader`, `TestValidateNeverReadsAFixedCurrency`, `TestACarriedFixedCurrencyFollowsTheReader`, `TestANestedAmountLabelsFixedCurrencyFollowsTheReader` |
| 7, 11 | `linkkey_reader_test.go` | `TestParamOptionsReadALinkKeyWithoutAJoin`, `TestALinkKeyBehindARuleThatJoinsNothingIsReadWithoutAJoin`, `TestALinkKeyBehindAFailedOneAnswerRuleIsBlank` |
| 7 | `linkkey_test.go` | `TestALinkKeyIsReadWithoutAJoin`, `TestALinkKeyWithoutAJoinKeepsTheRows`, `TestALinkKeyKeepsTheRulesOfItsTarget` |
| 7 | `partbounds_test.go` | `TestALookupOverAUnionSearchesEachPart`, `TestAFilterOnAUnionSearchesEachPart`, `TestPartBoundsKeepTheResult`, `TestAPartHoldsOnlyTheBoundsItStores`, `TestAnEqUnderOrOrNotBoundsNoPart`, `TestPartBoundsKeepTheTopics`, `TestALookupOverAUnionBoundsEachTermInsideAPart`, `TestABoundedUnionSendsNoUnionCTE` |
| 7 | `union_partconst_forms_test.go` | `TestAPartConstantFoldsAValueTerm`, `TestAPartConstantFoldsASortTerm`, `TestAPartConstantFoldsANotEqualTest`, `TestAPartConstantOfANumberFolds`, `TestAPartConstantFoldedFormKeepsTheRows` |
| 7 | `union_partconst_test.go` | `TestAPartConstantFoldsTheBranchesItMakesFalse`, `TestAPartConstantFoldedKeepsTheRows` |
| 8 | `aggonce_test.go` | `TestAnAggregateALevelReadsTwiceIsComputedOnce`, `TestAnAggregateReadTwiceNamesAnUnknownWhereAtEachRead`, `TestAnAggregateComputedOnceKeepsTheResult`, `TestAggregatesThatDifferStayApart`, `TestAnAggregateOfALookupReadTwiceKeepsTheResult`, `TestColumnsReadSeesAColumnALookupsValueReads` |
| 8 | `blankdetailcut_test.go` | `TestABlankPercentColumnKeepsTheLeafCut`, `TestABlankPercentColumnLeavesEveryResult`, `TestABlankColumnKeepsItsCurrencyAndOptions`, `TestABlankColumnKeepsTheNoticesOfItsDetailRows`, `TestAShownPercentColumnStillTurnsTheCutOff` |
| 8, 14 | `export_onepage_test.go` | `TestExportReadsAGroupedReportInOnePage`, `TestExportOfAGroupedReportStopsAtTheFormatsLimit`, `TestExportOfAGroupedPDFStopsAtTheFormatsLimit`, `TestExportReadsAFlatReportInOnePage`, `TestExportPastTheStatementLimitIsATimeout`, `TestPageLimit`, `TestTheRunEndpointKeepsMaxPage` |
| 8 | `fill_test.go` | `TestFillAddsRecordsWithNoRows`, `TestFillWithNoRowsSitsUnderOneTotal`, `TestFillWhereReadsLinksThroughTheRules`, `TestFillWithAPivot`, `TestFillComputesNothingUnderAFoldedAncestor`, `TestFillComputesOnlyUnderExpandedParents`, `TestFillRowOpensOnlyOntoTheNextLevelsFill`, `TestFillUnderFillParents`, `TestFillOnADeeperLevelSitsUnderEachParent`, `TestFillSitsUnderEveryCurrency`, `TestFillRowsTotalNoRows`, `TestFillWhereReadsTheParentRecordAndParams`, `TestFillWhereReadsABucketKey`, `TestFillIsRefusedWhereItCannotWork`, `TestFillReadsTheBaseRowsOnce` |
| 8 | `fillplan_test.go` | `TestAFillKeysetLoopsOverItsParentRowsFirst` |
| 8 | `having_test.go` | `TestHavingHidesGroupsAndAnUnsetParamHidesNone`, `TestAHiddenGroupHidesItsChildren`, `TestAHiddenGroupHidesItsChildrenWhenExpandedByKey`, `TestHiddenRowsTakeNoPlaceOnAPage`, `TestRunningValuesReadTheShownRowsOnly`, `TestADeeperHavingLeavesTheParentSubtotal`, `TestHavingReadsARecordField`, `TestHavingOnAnAmountNoColumnShows`, `TestHavingOnACarriedAmountGroupsByItsCurrency`, `TestHavingOnFillRows`, `TestHavingReadsAColumnAsItsCellShowsIt`, `TestHavingIsRefusedWhereItCannotWork`, `TestValidateChecksAHaving`, `TestAGroupWhoseChildrenAreAllHiddenDoesNotExpand`, `TestShownGroupsAreComputedOnce` |
| 8, 10 | `layout_cost_test.go` | `TestABalanceSheetShapedLayoutReadsTheLinesRuleOncePerLookup`, `TestABalanceSheetShapedLayoutLookupsMatchTheLines`, `TestALayoutRowReadingManyLookupsStillRuns`, `TestALookupPastTheColumnCapIsReadInline`, `TestALayoutWithALookupInALevelHavingRuns`, `TestReadsLayoutRow`, `TestLayoutCompilesEachEarlierRowCellOnce`, `TestLayoutCompilesEachEarlierRowCellOnceWithDerivedColumns`, `TestMaterializeSharedMarksRowsReadTwice`, `TestGroupStatementMaterializesTheRowsItReadsTwice`, `TestDetailStatementKeepsTheRowsInline` |
| 8 | `leafblank_test.go` | `TestARowWhoseLinkTheReaderCannotReadFallsUnderTheBlankGroupOnACutPage` |
| 8 | `leaforder_test.go` | `TestAGroupedRunOfManyOpenGroupsReadsItsDetailsOnce`, `TestTheDetailStatementComputesItsOpenGroupsOnce`, `TestAGroupedDetailStatementReadsItsRowsOnce`, `TestTheOpenGroupJoinOrderKeepsTheResult`, `TestAGroupedDetailStatementOfACollectionFindsItsGroupByAnIndex`, `TestTheOpenGroupJoinMatchesAKeyOfEveryKind`, `TestAGroupedRunOfAUnionWithManyOpenGroupsReadsItsRowsOnce`, `TestTheOpenGroupJoinOrderKeepsEveryPage` |
| 8 | `leafrows_test.go` | `TestAPageComputesTheRowsOfTheGroupsItCanReach`, `TestThePagesAreTheSameOverTheGroupsAPageCanReach`, `TestPagesOverTheGroupsTheyReachJoinIntoTheWholeRun`, `TestAPercentOfTheWholeReportKeepsEveryGroupsRows`, `TestAProbedConditionKeepsEveryGroupsRows`, `TestAMovedGroupIsReadOverTheGroupsAPageCanReach`, `TestAMovedGroupOffThePageIsReadOverTheGroupsAPageCanReach` |
| 8, 9 | `ledger_guard_test.go` | `TestABalanceShapedReportComputesItsBeginningBalanceOncePerStatement`, `TestACursorPageComputesItsBeginningBalanceOncePerStatement`, `TestARunExplainsNoWholeStatementForItsTopics` |
| 8, 11 | `reads_test.go` | `TestARunNamesTheCollectionsItReadRowsFrom`, `TestAnOptionsReadNamesTheCollectionsItReadRowsFrom`, `TestAFailedOptionsReadNamesWhatItRead`, `TestARunPastItsRowsNamesWhatItRead`, `TestAReadNamesTheWatchOfASourceWhoseHookRan`, `TestAUnionRunNamesEveryPartsCollection`, `TestAFailedRunNamesWhatItRead` |
| 8 | `rollup_rows_layout_test.go` | `TestARowsRollupTotalsUnderLayoutSections`, `TestARowsRollupSectionOverTwoCurrenciesIsBlank` |
| 8 | `rollup_rows_test.go` | `TestARowsColumnShowsItsRollupOnTheInnermostGroup`, `TestARowsTotalAddsTheRollupsWhenNoBaseRowPasses`, `TestARowsTotalAddsTheRollupsOfTheLevelBelow`, `TestARowsTotalOverARollupOfTwoCurrenciesIsBlank`, `TestARowsTotalOverLookedUpAmountsOfTwoCurrenciesIsBlank`, `TestARowsTotalOverAnAmountParamInAnotherCurrencyIsBlank`, `TestARowsTotalOverAParamAddedToAnotherCurrencyIsBlank`, `TestARowsTotalOverAParamRollupOfTwoCurrenciesIsBlank`, `TestARowsTotalOverADetailParamInAnotherCurrencyIsBlank` |
| 8 | `rollup_test.go` | `TestARollupShowsOnGroupSubtotalAndTotalRows`, `TestARollupThatReadsARecordIsBlankOnTheTotal`, `TestARollupReadsLookupsAndParams`, `TestARollupAddsALookedUpAmountOfItsColumnsField`, `TestARollupWithRowsTotalsNeedsAGroup`, `TestARollupWithRowsTotalsIsRefusedWithAPivotOrOnALayoutSection`, `TestARollupIsRefusedOnAChildRowOrPivotCellColumn`, `TestARollupIsRefusedOnAColumnAGroupGroupsBy`, `TestTwoGroupsByOneRollupColumnAreRefusedOnce`, `TestARollupMustHaveItsColumnsTypeAndCurrency`, `TestARollupOverAMixedSumIsBlankWithANotice`, `TestASortOnARollupOrdersTheGroups` |
| 8 | `rowsonce_test.go` | `TestMaterializeSharedMarksADetailStatementsRowsItsCTEsReadTwice`, `TestADetailStatementWithSectionsReadsThePeriodsRowsOnce`, `TestDetailRowsComputedOnceKeepTheResult`, `TestTheShownRowsReadOfAMovedGroupKeepsThePages`, `TestTheDetailProbeOfAMixedSortKeepsThePages` |
| 9 | `levellookuponce_test.go` | `TestALookupOnAGroupRowIsComputedOnce`, `TestALookupThatAHavingAddsUpIsComputedOncePerRow` |
| 9 | `linkonce_test.go` | `TestALinkLookupComputesTheValueItMatchesOnce` |
| 9 | `lookup_test.go` | `TestALookupReadsAnotherSourceUnderTheReadersRules`, `TestALookupMayReadTheRowsColumns`, `TestALookupInTheFilterPicksMinOrMaxAndIsBlankWithNoMatch`, `TestALookupNeverReadsARowTheReaderCannotList`, `TestACorrelatedLookupOnAGroupRowReadsTheGroupsKey`, `TestALookupReadsATotalColumnOnEveryRow`, `TestALookupReadsARunningValue`, `TestALayoutRowLooksAValueUp`, `TestALayoutLookupReadsParamsButNoColumn`, `TestALayoutLookupReadsSectionsAndEarlierRows`, `TestALookupIsRefusedWhereItCannotBeRead`, `TestALookupThatReadsAColumnTwiceCountsItTwice`, `TestASumLookupAddsTheMatchingRows`, `TestASumLookupOverTwoCurrenciesHasNoValueAndANotice`, `TestAnAggregateOverAMixedSumLookupHasNoValueAndANotice`, `TestAPivotCellOverAMixedSumLookupHasNoValue`, `TestALayoutRowOverAMixedSectionHasNoValue`, `TestAFormulaOverAMixedSumLookupHasNoValue`, `TestACountIsNeverBlankForCurrencies`, `TestAnEmptyMatchIsBlankForSumAndZeroForCount`, `TestACountLookupCountsRowsWithAValue`, `TestPickSumNeedsANumberOrAnAmount`, `TestAnOuterLeafCorrelatesALookupToItsRow`, `TestAnOuterLeafInANestedLookupReadsTheReportRow`, `TestAnOuterLeafIsBlankOnGroupRows`, `TestAnOuterLeafIsRefusedOutsideALookup`, `TestAnOuterLeafIsRefusedOnAToManyPath`, `TestALookupOfALookupThatReadsTheRowKeepsEveryRow`, `TestALookupOnALinkSearchesAnIndexOfTheRelation`, `TestALookupOnATwoHopLinkMatchesABlankMiddleRow`, `TestALookupOnADetailRowIsComputedOnce` |
| 9 | `lookupbounds_test.go` | `TestALookupsDayComparisonBoundsTheStoredDay`, `TestALookupsDayBoundSkipsAColumnThatIsALookup`, `TestALookupOnAUnionBoundsTheDayInsideEachPart`, `TestALookupsDayBoundsKeepTheEdgeDays` |
| 9 | `lookupeq_test.go` | `TestKnownLinksWritesEachPartInTwoForms`, `TestALookupOnAKnownLinkSearchesTheLinkAndTheDay`, `TestKnownLinksKeepTheResult`, `TestAFormulaColumnAsTheLookedForValueKeepsTheRange`, `TestAParamOrAConstantAsTheLookedForValueGetsTheEquality`, `TestAWhereWithTwoLinkBoundsTakesBothEqualities` |
| 9 | `lookuphoist_test.go` | `TestALookupThatReadsARowValueIsNotGroupInvariant`, `TestALookupThatReadsOnlyTheGroupRecordAndParamsIsGroupInvariant`, `TestALeafThatRecordsNoReadIsStillARowRead`, `TestALeafOfAnUnknownKindIsARowRead` |
| 9 | `pagedcells_test.go` | `TestARowsOwnLookupsAreComputedForThePagesRows`, `TestAHoistedValueTheCellsReadSeveralTimesIsComputedOnce`, `TestAPagedDetailWithNoGroupsKeepsTheRowsInline`, `TestCellsBeforeThePageIsTheOldDetailSelect`, `TestADetailSelectWithNoLookupOfItsOwnIsWrittenAsBefore`, `TestCellsComputedForThePageKeepTheResult`, `TestGroupsWithChildRowsComputeTheirCellsForThePage`, `TestALookupOfARunningValueIsComputedAboveTheCutOverTheRunningValue`, `TestAProbedLookupOfARunningValueKeepsTheWholeSelect`, `TestALookupASortKeyReadsStaysBelowThePageCut`, `TestAValueBelowTheCutThatReadsARunningValueKeepsTheWholeSelect` |
| 11 | `ruleonce_test.go` | `TestEveryRuleKindReadsTheListAPIsRows`, `TestARuleOneAnswerServesLeavesTheStatement`, `TestARuleThatReadsItsRowStaysInTheStatement`, `TestAColumnRuleOfTheZooIsAsked`, `TestARuleAnswerBelongsToOneRunAndOneReader`, `TestAProbeKeyHoldsItsValues`, `TestAFailedRuleProbeFailsTheRun`, `TestARuleProbeIsUnderTheRunTimeLimit`, `TestAnAnsweredRuleKeepsTheRunsTopics`, `TestAUnionPartsRuleIsAnswered`, `TestNamesTable`, `TestParamOptionsUnderAnAnsweredRule`, `TestABalanceSheetShapedStatementHoldsNoRule` |

## Measurements

These are the times of the Go engine, measured on 2026-12-24. The TypeScript engine is held to the bars. The speed gate is the test in which the new way of work must meet the bars on this data. The table of the bars has its values in the column `v1`. In the other tables this column is empty until the later speed tests fill it.

### The bars

| Bar | Limit | Go | Lines read | v1, the speed gate |
|---|---|---|---|---|
| One year or all accounts, 500,000 lines | 2 s | test ledger 1,045; General Ledger 1,244; Transaction Detail 969 | test ledger 166,668 (153,848 posted); the two others 94,512 | test ledger 1,195; the two others not measured |
| One month with an account filter, 500,000 lines | 1 s | test ledger 14.2; General Ledger 139; Transaction Detail 64.5 | test ledger 584 (539 posted); the two others 3,038 | test ledger 47; the two others not measured |
| CSV of about 50,000 rows | 5 s | 1,230 (48,560 rows) | 48,009, all lines | 1,478 |
| The run with the largest statement, 500,000 lines | 2 s | Balance Sheet accrual 838, cash 1,027 | 12,378, and the stored months; cash also 3,054 cash lines | cash 332; accrual not measured |

The values of `v1` are whole calls at the client with no idle runtime. They have no load, check or compile of a report definition: see "The speed gate".

All times on this page are medians in milliseconds, if no unit is written. "Test ledger" is the ledger of the engine tests. Its screen runs have 107 accounts and give one page of 200 rows.

"Lines read" is the number of journal lines that pass the period and the account filter of the run, counted in the saved databases. SQLite can step over more lines than that. For Excel at 3,000 and 6,000 lines the number is calculated: the size and 9 lines of the base data. A table without this column: the lines were not counted. A "stored month" is a row with the total of one account in one month.

**Excel at 48,000 lines has no Go time.** Go refused it after 60 s ("The report took too long to export."). So the bar of the new Excel writer at this size is the bar of the owner, not a comparison with Go.

### How it was measured

- Machine: Apple M4 Pro, 14 cores (10 fast, 4 efficient), 48 GiB, macOS 27.2.1, Go 1.27.5, `modernc.org/sqlite` 1.57.0.
- Code: core at `f70f5a8d1251`, the books package at `1def4cb2dedf`, with the two patches of "Make the data again". The patches add clocks and saved data. They do not change the engine. The timed runs have no topic check and no SQL log. The tests have both, so older recorded numbers are higher.
- Each value is the median of 5 runs, after one warm-up run that does not count. The one run of Excel at 48,000 lines is the exception.
- One process at a time, in a quiet window: a time in which no other work on the machine was allowed to start a heavy run.
- "Load" is the load average of 1 minute, before and after the runs of the case.
- The databases of books were made before the window. The timed process compared the number of rows of five tables, the schema with its indexes, the statistics and the SQLite settings with those at the writing. In the warm-up run it compared the number of rows of each statement, result and CSV, or the text of the refusal. It did not compare the values.

**What a time has in it.**

- A screen run is the call of the engine in the process: load the definition, make the SQL, read the rows, assemble the page. It has no HTTP, no check of the session and no JSON. The JSON of the test ledger is in its own column.
- An export of the test ledger is the call that makes the file in memory. It has the access check of the report, but no HTTP, no session and no audit row.
- A CSV of books is a request to the export route in the process, with the session and the audit row, but with no network. The time also has the making of the routes, one time for each run.
- The speed gate measures the whole call at the client. That is more work than these Go times. The bar is the limit. "The whole call at a client" below compares the two for six runs of Go.

| Values | Run directory in `scratch/gate/` | Time of the runs |
|---|---|---|
| Layout, ledger, days, CSV, Excel 3,000 and 6,000 | `core-turn-1224-052201-1976` (run 3) | 05:22:02 to 05:23:22 |
| Screen runs | `core-turn-1224-051907-91408` (run 2) | 05:19:09 to 05:21:51 |
| Excel 48,000 | `core-turn-1224-051157-71635` (run 1) | from 05:17:44 |
| Books | `books-turn-1224-063756-15216` | 06:37:57 to 06:42:26 |
| A/R Aging L with Customer Balance L, and 1099 S | `again-1/` of the books run: the repeat | in the same window |

Run 1 is not used for its other cases, because other work ran tests in the window. In run 2, all cases but the screen runs are dropped, because the load went to 13.7.

### No window was fully quiet

- **A load below 8 is no proof of a quiet machine.** In run 1 it was 5 to 7 while other work ran tests.
- Core window, runs 2 and 3: an Android emulator (up to 1 core), the file index and the photo analysis of macOS (about 1 core each, at times), and short `node` processes. The machine was not sampled while Excel 48,000 ran.
- (*) A `node` process used about 1.5 cores from 05:22:53 to 05:23:00, at the start of Excel 6,000. Its first two runs are the slowest: 5,048 and 4,880 ms.
- Books window: `fseventsd` of macOS used about 1 core in each case. The Android emulator, an iOS simulator (about 2% of a core) and one dev server were on, and idle. `rustfmt` used 1 core during A/R Aging L and 1099 S, so these two ran again. `searchpartyd` had about half a core one time in General Ledger 500,000 and one time in 1099 L.
- This measurement started no copy and no delete of a clone, `node_modules` or a build directory in the windows. For the other work on the machine this is not known. The sampler saw a short `rsync` of another program at 05:23:18, during Excel 6,000.

### The engine: the statement of a layout

One group statement, without the rows of the page. "Whole" was measured apart from its parts, so the parts do not add up to it exactly.

| Report | Lines | Whole | Go before the statement | Prepare | SQL | Load | v1 |
|---|---|---|---|---|---|---|---|
| trialBalance | 300 | 2.4 | 0.5 | 0.4 | 0.6 | 5.3, 5.3 |  |
| trialBalance | 3,000 | 5.8 | 0.6 | 0.5 | 3.7 | 5.3, 5.3 |  |
| trialBalance | 30,000 | 37.0 | 0.6 | 0.5 | 34.3 | 5.3, 5.3 |  |
| balanceSheet | 300 | 20.3 | 4.7 | 8.7 | 2.9 | 5.3, 5.3 |  |
| balanceSheet | 3,000 | 37.1 | 4.6 | 8.7 | 19.0 | 5.3, 5.3 |  |
| balanceSheet | 30,000 | 219 | 4.7 | 8.5 | 198 | 5.3, 5.4 |  |
| balanceSheetLevels | 300 | 14.0 | 3.3 | 5.9 | 2.6 | 5.3, 5.3 |  |
| balanceSheetLevels | 3,000 | 25.2 | 2.8 | 6.3 | 13.9 | 5.3, 5.3 |  |
| balanceSheetLevels | 30,000 | 145 | 2.6 | 5.9 | 134 | 5.3, 5.3 |  |

At 300 lines most of the time is Go and the prepare. At 30,000 lines it is the SQL.

### The engine: a balance report over many accounts

| Accounts | Whole | Load | v1 |
|---|---|---|---|
| 60 | 22.0 | 5.2, 5.2 |  |
| 200 | 40.4 | 5.2, 5.2 |  |

### The engine: the comparison of a day

The SQL time of the same statement with the bare column / with `substr(date, 1, 10)`. Load 4.9 to 5.2.

| Lines | Filter | No index | Index `date` | Index `posted, date` |
|---|---|---|---|---|
| 300 | between | 0.2 / 0.2 | 0.4 / 0.4 | 0.5 / 0.4 |
| 300 | lte | 0.5 / 0.5 | 0.8 / 0.6 | 0.8 / 0.8 |
| 300 | gte | 0.4 / 0.4 | 0.6 / 0.6 | 0.6 / 0.6 |
| 3,000 | between | 0.6 / 0.7 | 0.7 / 0.8 | 0.8 / 0.8 |
| 3,000 | lte | 3.3 / 3.4 | 3.9 / 3.7 | 3.9 / 3.9 |
| 3,000 | gte | 1.2 / 1.2 | 1.4 / 1.4 | 1.4 / 1.5 |
| 30,000 | between | 5.6 / 6.0 | 4.5 / 4.8 | 4.7 / 4.7 |
| 30,000 | lte | 33.0 / 33.8 | 38.9 / 39.1 | 38.1 / 39.3 |
| 30,000 | gte | 12.1 / 12.2 | 12.8 / 12.7 | 12.5 / 13.1 |

### The engine: an export

One group (the account), all groups open, 10 columns, no filter: it reads all three years, and also the lines that are not posted. The time is from the call to the last byte of the file. The number of accounts made for the test is 30 + lines / 200: 270 at 48,000 lines. 48,000 lines give 48,560 rows in the CSV (3.1 MB).

| File | Lines read | Whole | Group statement | Detail statement | Rest: rows to cells to file | Load | Run | v1 |
|---|---|---|---|---|---|---|---|---|
| CSV, 48,000 lines | 48,009 | 1,230 | 137 | 832 | 251 | 5.0, 4.8 | 3 |  |
| Excel, 3,000 lines | 3,009 | 1,323 | 8.4 | 50.1 | 1,260 | 4.8, 4.8 | 3 |  |
| Excel, 6,000 lines (*) | 6,009 | 4,837 | 16.7 | 101 | 4,720 | 4.8, 4.2 | 3 |  |
| Excel, 48,000 lines | 48,009 | refused after 60 s | 141 | 850 | 59,012 | 5.5, 6.8 | 1 |  |

Excel needs 3.7 times the time for two times the lines: the writer is the cost, not the SQL. The CSV had a memory peak of 888 MiB in the whole process, with the making of its data.

### The engine: a screen run

One page of 200 rows, all groups open, 107 accounts, no stored months.

The lines are spread over 2024 to 2026, in four months of each year. The year 2025 has 166,668 of the 500,000 lines, and 153,848 of them are posted. March 2025 with the one account has 539 posted lines.

| Run | Lines | Lines read | Whole | Group statement | Detail statement | Rest | JSON of the answer | Load | v1 |
|---|---|---|---|---|---|---|---|---|---|
| One year, all accounts | 50,000 | 16,668, posted 15,386 | 115 | 53.6 | 56.0 | 3.1 | 0.5 | 6.5, 6.5 |  |
| One year, all accounts | 500,000 | 166,668, posted 153,848 | 1,045 | 520 | 519 | 3.4 | 0.5 | 6.2, 5.9 |  |
| One month, one account | 50,000 | 57, posted 54 | 5.8 | 0.8 | 1.3 | 1.0 | 0.2 | 6.5, 6.5 |  |
| One month, one account | 500,000 | 584, posted 539 | 14.2 | 3.2 | 6.6 | 1.5 | 0.6 | 5.9, 5.9 |  |

Almost all of the time of the year is the SQL, about half in each statement. "Rest" also has the assembly of the page. The whole also has 2 to 3 ms in which Go finds the collections that a statement reads; the export has this too. The JSON column was measured with `json.Marshal`. The server writes its answers with a different encoder of Go.

### Books: General Ledger (GL), Trial Balance (TB), Balance Sheet (BS), Transaction Detail (TD)

The sizes are journal lines. 500,000 lines are 250,000 entries, with 2,000 customers and about 100,000 invoices. The load in all books runs was 3.0 to 4.0. All lines are posted.

The last day is 2026-11-18. "Month" is 1 to 18 November (7,452 lines). "Year" is 1 January to 18 November (94,512 lines). GL, TB and BS read the stored months for the time before that. GL and TB read the lines of the last month only (GL: of its period). BS reads the lines of 1 to 18 November of 2026 and of 2025, for its column of the prior year.

These databases have 6,405 stored months. The test ledger has none, so do not compare the times of the two directly.

| Run | Lines read at 500,000 | 10,000 | 100,000 | 500,000 | Bar at 500,000 | Load at 500,000 | v1 |
|---|---|---|---|---|---|---|---|
| GL 1 all accounts, month | 7,452 | 92.4 | 182 | 342 | 2 s | 3.5, 3.5 |  |
| GL 2 all accounts, year | 94,512 | 103 | 345 | 1,244 | 2 s | 3.5, 3.4 |  |
| GL 3 busy account, month | 3,038 | 59.3 | 94.0 | 139 | 1 s | 3.4, 3.4 |  |
| GL 4 small account, month | 9 | 50.0 | 78.5 | 76.6 | 1 s | 3.4, 3.4 |  |
| GL 5 three accounts, year | 47,426 | 79.7 | 203 | 755 | 2 s | 3.4, 3.4 |  |
| TB 1 all accounts, as of | 7,452 | 51.7 | 183 | 654 | 2 s | 3.2, 3.2 |  |
| TB 2 busy account, as of | 3,038 | 31.5 | 75.9 | 252 | 1 s | 3.4, 3.4 |  |
| TB 3 three accounts, as of | 3,728 | 32.9 | 92.8 | 325 | 1 s | 3.4, 3.4 |  |
| BS 1 accrual, as of | 12,378 | 161 | 278 | 838 | 2 s | 3.4, 3.6 |  |
| BS 2 cash, as of | 12,378, and 3,054 cash lines | 165 | 322 | 1,027 | 2 s | 3.5, 3.4 |  |
| TD 1 all accounts, month | 7,452 | 30.5 | 56.9 | 154 | 2 s | 3.4, 3.4 |  |
| TD 2 all accounts, year | 94,512 | 44.9 | 199 | 969 | 2 s | 3.3, 3.2 |  |
| TD 3 busy account, month | 3,038 | 26.2 | 35.9 | 64.5 | 1 s | 3.2, 3.2 |  |
| TD 4 small account, month | 2 | 25.8 | 25.3 | 25.8 | 1 s | 3.2, 3.2 |  |
| TD 5 three accounts, year | 47,432 | 37.9 | 113 | 520 | 2 s | 3.2, 3.9 |  |
| TD 6 busy account, month, cash | 3,038 and 791 cash lines, at most | 27.1 | 40.5 | 72.6 | 1 s | 3.9, 3.9 |  |

### Books: where the time of the Balance Sheet goes

The largest statement has 251,730 characters and 1,219 values, and gives 14 rows. It was timed alone.

| Method | Lines | Whole run | Prepare | SQL | Load |
|---|---|---|---|---|---|
| accrual | 10,000 | 161 | 100 | 20.5 | 3.3, 3.3 |
| accrual | 100,000 | 278 | 101 | 140 | 3.7, 3.7 |
| accrual | 500,000 | 838 | 102 | 698 | 3.9, 3.8 |
| cash | 10,000 | 165 | 101 | 27.0 | 3.3, 3.2 |
| cash | 100,000 | 322 | 101 | 181 | 3.7, 3.7 |
| cash | 500,000 | 1,027 | 102 | 890 | 3.8, 3.6 |

The prepare is about 100 ms at each size. At 500,000 lines the SQL is more than 80% of the run. For the other books runs only the whole time was measured.

### Books: S and L

S has 50,000 journal lines, and L has 500,000. The other counts are ten times larger in L. The lines that each of these runs reads were not counted.

| Data | S | L |
|---|---|---|
| Customers (A/R) or vendors (A/P) | 200 | 2,000 |
| Invoices or bills | about 10,000 | about 100,000 |
| Payments | about 8,000 | about 80,000 |
| Open items on the last day | about 800 | about 8,000 |

| Run | S | L | Bar at L | Load at S | Load at L | v1 |
|---|---|---|---|---|---|---|
| A/R Aging: 1 default | 51.1 | 311 | 1 s | 3.4, 3.4 | 3.1, 3.1 |  |
| A/R Aging: 2 past day | 60.2 | 393 | 1 s | 3.4, 3.4 | 3.1, 3.2 |  |
| A/R Aging: 3 largest balance | 53.2 | 312 | 1 s | 3.4, 3.7 | 3.2, 3.2 |  |
| A/R Aging: 4 one family | 22.0 | 24.4 | 1 s | 3.7, 3.7 | 3.2, 3.2 |  |
| A/R Aging: 5 customer opened | 53.1 | 329 | 1 s | 3.7, 3.7 | 3.2, 3.2 |  |
| A/R Aging: 6 item opened | 71.4 | 431 | 1 s | 3.7, 3.7 | 3.2, 3.1 |  |
| A/R Aging: 7 CSV export | 182 | 1,100 | 5 s | 3.7, 3.7 | 3.1, 3.2 |  |
| Customer Balance: same day | 93.5 | 970 | none | 3.7, 3.7 | 3.2, 3.2 |  |
| A/P Aging: 1 default | 32.4 | 195 | 1 s | 3.7, 3.7 | 3.8, 3.8 |  |
| A/P Aging: 2 past day | 36.6 | 237 | 1 s | 3.7, 3.7 | 3.8, 3.8 |  |
| A/P Aging: 3 largest balance | 31.7 | 195 | 1 s | 3.7, 3.7 | 3.8, 3.7 |  |
| A/P Aging: 4 five vendors | 13.0 | 15.2 | 1 s | 3.7, 3.7 | 3.7, 3.7 |  |
| A/P Aging: 5 vendor opened | 33.0 | 208 | 1 s | 3.7, 3.7 | 3.7, 3.7 |  |
| A/P Aging: 6 item opened | 41.9 | 221 | 1 s | 3.7, 3.7 | 3.7, 3.7 |  |
| A/P Aging: 7 CSV export | 148 | 857 | 5 s | 3.7, 3.7 | 3.7, 3.5 |  |
| Expenses by Vendor: 1 default | 46.2 | 323 | 1 s | 3.7, 3.7 | 3.4, 3.4 |  |
| Expenses by Vendor: 2 middle months | 17.4 | 47.9 | 1 s | 3.7, 3.7 | 3.4, 3.4 |  |
| Expenses by Vendor: 3 cash | 81.7 | 690 | 1 s | 3.7, 3.7 | 3.4, 3.3 |  |
| Expenses by Vendor: 4 largest expenses | 46.1 | 322 | 1 s | 3.7, 3.7 | 3.3, 3.3 |  |
| Expenses by Vendor: 5 with activity | 47.1 | 324 | 1 s | 3.7, 3.7 | 3.3, 3.2 |  |
| Expenses by Vendor: 6 five vendors | 17.9 | 49.6 | 1 s | 3.7, 3.7 | 3.2, 3.2 |  |
| Expenses by Vendor: 7 vendor opened | 60.0 | 338 | 1 s | 3.7, 3.7 | 3.2, 3.2 |  |
| Expenses by Vendor: 8 CSV export | 444 | 389 (a refusal) | 5 s | 3.7, 4.0 | 3.2, 3.4 |  |
| Vendor Balance: 1 default | 45.8 | 336 | 1 s | 4.0, 4.0 | 3.4, 3.4 |  |
| Vendor Balance: 2 past day | 28.5 | 175 | 1 s | 4.0, 4.0 | 3.4, 3.3 |  |
| Vendor Balance: 3 largest balance | 45.1 | 335 | 1 s | 4.0, 4.0 | 3.3, 3.3 |  |
| Vendor Balance: 4 with activity | 45.7 | 336 | 1 s | 4.0, 4.0 | 3.3, 3.6 |  |
| Vendor Balance: 5 five vendors | 16.4 | 50.5 | 1 s | 4.0, 4.0 | 3.6, 3.6 |  |
| Vendor Balance: 6 vendor opened | 57.6 | 353 | 1 s | 4.0, 4.0 | 3.6, 3.6 |  |
| Vendor Balance: 7 CSV export | 460 | 400 (a refusal) | 5 s | 4.0, 3.9 | 3.6, 3.6 |  |
| 1099: 1 default | 52.1 | 350 | 1 s | 3.0, 3.0 | 3.4, 3.4 |  |
| 1099: 2 all 1099 vendors | 53.1 | 351 | 1 s | 3.0, 3.0 | 3.4, 3.4 |  |
| 1099: 3 not tracked | 80.4 | 610 | 1 s | 3.0, 3.0 | 3.4, 3.2 |  |
| 1099: 4 1099-NEC | 25.5 | 55.5 | 1 s | 3.0, 3.0 | 3.2, 3.2 |  |
| 1099: 5 largest reportable | 52.4 | 350 | 1 s | 3.0, 3.0 | 3.2, 3.1 |  |
| 1099: 6 five vendors | 31.4 | 111 | 1 s | 3.0, 3.0 | 3.1, 3.1 |  |
| 1099: 7 box opened | 68.2 | 366 | 1 s | 3.0, 3.0 | 3.1, 3.1 |  |
| 1099: 8 CSV export | 139 | 563 | 5 s | 3.0, 3.1 | 3.1, 3.1 |  |

- **Two results at L are refusals, not files:** the CSV of Expenses by Vendor and of Vendor Balance has more than 50,000 rows, and Go refuses it with status 422. Do not compare the time of a written file with them.
- The bar of 5 s also holds for these CSV files at S, and all are below it.
- The other bar is L at most 15 times S. The largest is 8.4 (Expenses by Vendor, cash), and 10.4 for Customer Balance, which has no bar.

### Books: the other runs

20,000 audit rows; 20,000 stock moves of 200 items; 20,000 bank lines.

| Run | Median | Bar | Load | v1 |
|---|---|---|---|---|
| Audit Log: bookkeeper | 154 | 300 ms | 3.1, 3.1 |  |
| Audit Log: admin | 187 | 300 ms | 3.1, 3.1 |  |
| Inventory Valuation: Summary default | 85.8 | 2 s | 3.1, 3.1 |  |
| Inventory Valuation: Summary every item open | 175 | 2 s | 3.1, 3.1 |  |
| Inventory Valuation: Detail default | 254 | 2 s | 3.1, 3.1 |  |
| Inventory Valuation: Detail all dates | 167 | 2 s | 3.1, 3.0 |  |
| Reconcile lines: the lines query | 112 | 2 s | 3.0, 3.0 |  |

### The whole call at a client

The same engine through the real routes of the old server, on copies of the saved databases. The client was in the same process, on a local TCP connection that stayed open. It sent the token of a signed-in user and read to the last byte. The old app calls the same two routes: `POST /api/reports/run` for a screen, with the id of a saved report, and `POST /api/reports/export` for a file.

| Run | Lines read | Engine alone | Whole call | Difference | Smallest and largest difference | Bytes of the answer | Load |
|---|---|---|---|---|---|---|---|
| Test ledger, one year, 500,000 lines | 166,668, posted 153,848 | 1,395 | 1,360 | -226 | -873 to 134 | 104,735 | 32.6, 29.1 |
| Test ledger, one month, one account, 500,000 lines | 584, posted 539 | 19.3 | 19.9 | 0.6 | -2.1 to 4.7 | 105,063 | 29.1, 29.1 |
| Test ledger, CSV of 48,000 lines | 48,009 | 1,416 | 1,464 | 29.2 | -168 to 471 | 3,131,154 | 29.1, 29.9 |
| General Ledger, year, 500,000 lines | 94,512 | 1,499 | 1,601 | 13.9 | -258 to 102 | 110,139 | 28.9, 22.6 |
| General Ledger, month, busy account, 500,000 lines | 3,038 | 168 | 177 | 8.6 | -8.4 to 33.3 | 111,983 | 22.6, 22.6 |
| Balance Sheet, cash, 500,000 lines | 12,378, and 3,054 cash lines | 1,456 | 1,308 | -5.7 | -277 to 430 | 10,240 | 21.8, 35.4 |

- "Difference" is the median of the five differences between a whole call and the engine run beside it. The order of the two changed each time.
- **This was not a quiet window.** The load was 22 to 35. So these times are higher than those of the other tables. Compare only the columns of this table with each other.
- **The difference is not exact.** In each of the six runs it is less than zero at least one time, and that is not possible as a cost. So the noise is larger than the cost of the route. The two month runs have the least noise: 0.6 and 8.6 ms. A quiet window is necessary for an exact cost.
- The whole call has the session, the access rule of the report, the JSON or the file, and for the CSV the audit row. It does not have the added middleware of the complete server (error reports, OAuth, quota, read-only mode, backup), TLS or a browser.
- In the warm-up run, each value of the rows of the answer was equal to that of the engine, and the CSV was equal byte for byte. The server did not compress an answer.

### The saved statements

`packages/core/server/internal/reports/corpus/gate/` has the statements of the export and of the screen runs, with their bound values in order: 5 files, 53 KB. In each file, `statements[0]` is the group statement and `statements[1]` the detail statement. `rows` and `ms` are of the one run that saved them, not medians. In the two files of the Balance Sheet, which are not in the repo, both are 0: they were not recorded.

- Each file belongs to ONE database, because some row ids are random. Each statement was run again on its database with a plain SQLite, and gave the recorded number of rows.
- They have no private data. All values are ids of the test data, days, numbers, `USD` and "(no name)". The databases have only made data.
- They have no rule of a reader: the reader sees all rows.
- The statements of the Balance Sheet name the tables of a feature package, so they are not in core. They stay in the scratch directory.

### What the speed gate compares with

The databases and the statements of the Balance Sheet are in `scratch/gate/`, on the machine of the measurement only.

| Case | Statements | Database | SQL in Go | Whole in Go, no HTTP |
|---|---|---|---|---|
| Export of 48,000 lines | `gate/export-48000.json` | `core-turn-1224-052201-1976/db/export-48000.db` (11 MB) | 137 + 832 | 1,230 |
| One year, 500,000 lines | `gate/screen-500000-107-year.json` | `core-turn-1224-051907-91408/db/screen-500000-107.db` (102 MB) | 520 + 519 | 1,045 |
| One month, one account, 500,000 lines | `gate/screen-500000-107-month-account.json` | `core-turn-1224-051907-91408/db/screen-500000-107.db` (102 MB) | 3.2 + 6.6 | 14.2 |
| One year, 50,000 lines | `gate/screen-50000-107-year.json` | `core-turn-1224-051907-91408/db/screen-50000-107.db` (11 MB) | 53.6 + 56.0 | 115 |
| One month, one account, 50,000 lines | `gate/screen-50000-107-month-account.json` | `core-turn-1224-051907-91408/db/screen-50000-107.db` (11 MB) | 0.8 + 1.3 | 5.8 |
| Largest statement, accrual | not in the repo: `books-data-turn-1224-053028-91143/statements/books-statements-500k-balance-sheet-accrual.json` | `books-data-turn-1224-053028-91143/db/books-statements-500k.db` (661 MB) | 698, and prepare 102 | 838 |
| Largest statement, cash | not in the repo: `books-data-turn-1224-053028-91143/statements/books-statements-500k-balance-sheet-cash.json` | `books-data-turn-1224-053028-91143/db/books-statements-500k.db` (661 MB) | 890, and prepare 102 | 1,027 |

- `zoo_ledger_lines` has the indexes `(account, date)` and `(entry, position)`. It has no index that starts with `date`, and no covering index.
- For the first five rows the SQL time also has the prepare and the read of all rows into Go. For the Balance Sheet the statement was stepped to its last row, and no value was read.
- The first five need only standard SQLite functions. The Balance Sheet also needs `tc_add_months`, `tc_div`, `tc_fiscal_year` and `tc_round` of the Go engine.
- The Balance Sheet makes two statements in a run: a short one of 94 characters, and the large one, which gives 14 rows.

### The speed gate

Measured on 2026-12-24, from 09:59 to 10:07, in a quiet window. **All four cases pass, also with no idle runtime,** with a read rule that keeps the indexes. With the slow form of the rule, the Balance Sheet does not pass. The year, the month and the CSV pass with it too.

The code was a spike and is not in the repo: routes that run the recorded statements of the Go engine with `ctx.db.read` and answer. Before the measurement, the answers were compared with Go:

- **The year and the month:** the route assembles the page. Its JSON was equal to that of the Go route, but the comparison ignores a field that Go writes with an empty value (`false`, `''`, `0`, `null`) and that v1 leaves out. So the answers are smaller: 90,937 bytes for the year, and 104,735 in Go.
- **The CSV:** equal byte for byte.
- **The Balance Sheet:** the route gives the 14 rows of the statement as JSON, 8,347 bytes. It assembles no page; Go does, with 10,240 bytes. The time of this work is not measured. The 14 rows were equal to those of the recorded statement in another SQLite, not to an answer of the Go engine.

| Case, 500,000 lines | Limit | v1, no idle runtime (95th percentile) | v1, 1 idle runtime (95th percentile) | Go engine, baseline | Go engine and Go whole call, in this window | v1 against Go, whole call: no idle, 1 idle |
|---|---|---|---|---|---|---|
| One year, all accounts | 2,000 | 1,195 (1,250) | 1,116 (1,143) | 1,045 | 1,048 and 1,049 | 1.1, 1.1 |
| One month, one account | 1,000 | 47.2 (49.6) | 13.2 (13.9) | 14.2 | 12.5 and 13.3 | 3.5, 1.0 |
| Balance Sheet, cash | 2,000 | 332 (339) | 299 (303) | 1,027 | 1,040 and 1,043 | 0.3, 0.3 |
| CSV of 48,000 lines (its own database) | 5,000 | 1,478 (1,499) | 1,440 (1,484) | 1,230 | 1,196 and 1,211 | 1.2, 1.2 |
| All lines, one page (information, beside the bar of the year; no Go time) | 2,000 | 1,439 (1,491) | 1,403 (1,437) | | | |
| Totals for each account, one year (no limit, no Go time) | | 203 | 169 | | | |
| Empty call | | 34.7 (35.5) | 0.4 (0.8) | | | |

- Each main case is the median of 20 calls. A part or a variant is the median of 5, and the Go times of this window too. With 5 calls, the 95th percentile is the slowest call.
- Load: 5.7 at the start, 2.5 at the end. The other processes used 25 to 163% of one core of 14. The rule, fixed before the window: more than 200% makes a case not valid.
- **Copies and deletes in the window:** the gate made none while v1 was measured. In the Go runs after it, the script copied (as clones of the file system) the two test programs and two databases between the runs, and deleted the copies at the end. Another program ran `rsync --delete`: one time in the comparison before the measurement (09:59:51), two times in the measurement of v1 (10:00:27 and 10:01:13) and one time in the Go runs (10:06:35), with 13 to 49% of a core. The log does not show which program started it. It is in the 25 to 163%.
- SQLite: 3.50.2 in the server, 3.54.1 in Node. The Go engine has SQLite translated to Go, 3.53.3.
- **Slower than Go:** the year, the CSV, and the month with no idle runtime. In the month the difference is the start of a runtime, about 34 ms.
- The first call of a case was not much slower than its median, with no idle runtime: the CSV 1,483 against 1,478, the Balance Sheet 336 against 332.
- Memory: the whole server had a peak of 259 to 361 MB (the CSV 329, the Balance Sheet 360). This is not the memory of one call.

**Where the time goes,** in ms:

| Part | Year | Month | All lines | CSV |
|---|---|---|---|---|
| SQLite alone in the server, `SELECT count(*) FROM (statement)`: group + detail | 566 + 565 | 3 + 5 | 718 + 697 | 65 + 389 |
| The full statements in SQLite of Node, with no rule: group + detail | 537 + 547 | 2.2 + 4.3 | 634 + 645 | 59 + 495 |
| In the route: group + detail + page and JSON | 596 + 588 + 1 | not measured | 713 + 696 + 2 | see below |

With `count(*)`, SQLite can leave out work, because nobody reads the columns. So the first row is an estimate, and it can be too low.

- **A screen run is almost only SQLite.** The page and its JSON are 1 to 2 ms.
- **The largest part of the CSV is the way of the rows into the runtime.** This is an estimate, the difference of two measured times. The read of the 48,009 rows with no work on them takes 1,121 ms. SQLite needs 454 of them by `count(*)`, or 554 by Node. The rest is about 0.6 to 0.7 s, 12 to 14 µs for each row, of a route time of 1,427 ms. Our own work is about 0.3 s: cells 87, group keys 15, text 205.
- **The text of the Balance Sheet** has 249,306 characters in 3,553 pieces. One tree of fragments takes 7.5 ms to build, and one string 0.6 ms. The prepare is about 100 ms, and the run with its prepare 296 ms.

**Other forms of the rule and of the indexes,** no idle runtime, 5 calls:

| Form | Year | Month | All lines (information) | Balance Sheet | CSV | Totals |
|---|---|---|---|---|---|---|
| The bar | 2,000 | 1,000 | 2,000 | 2,000 | 5,000 | none |
| Main form (20 calls): the rule names one field of the row, covering indexes | 1,195 | 47 | 1,439 | 332 | 1,478 | 203 |
| The rule names two fields of the row | 1,019 | **541** | **1,891** (slowest 1,924), not proven | **2,171** (slowest 2,364), does not pass | 1,509 | 184 |
| No covering index | 1,172 | 47 | not measured | not measured | not measured | 204 |
| An index of the field of the rule, no covering index | not measured | not measured | not measured | 363 | not measured | not measured |
| 19 more companies with 1,000 lines each | 1,165 | 47 | not measured | not measured | not measured | not measured |

- "Not proven": less than 300 ms are left to the bar, and the gate has no load, check and compile of a definition.
- **The year is faster with the slow form,** 1,019 against 1,195 ms. It reads a third of all lines, so an index does not help it much. The exact reason is not proved.
- **The row "No covering index" says nothing about covering indexes.** The covering index of the test ledger starts with the company, the field of the rule. The server keeps the rule out of the choice of the index, so SQLite used `(account, date)` for the year and the month in both forms. The plan of the totals was not recorded. Only the Balance Sheet compares a covering index that SQLite used: 332 against 363 ms.

"A read rule that keeps the indexes" in `CONVERSION.md` has the two forms, the reason and the check.

**A user's formula runs only behind two barriers.** The statements of this gate have no formula of a user beside the rule of the reader. A user's formula beside the rule can run on a hidden row, and its error then tells that the row exists. A trial in SQLite 3.53.4 on a copy of the test data showed this for a formula in `WHERE`. So each formula of a user reads only from `WITH v AS MATERIALIZED (… LIMIT -1)`, the rows that passed the rule ("A read rule that keeps the indexes" in `CONVERSION.md`). With both barriers, none of the 42 trials gave an error for the hidden row (14 forms, 3 sets of indexes). With the row made visible, all 14 forms gave it.

The barriers did not make large reads slower. Only the SQL ran, in the SQLite of Python, on a busy machine: median of 9, all lines, equal answers. The gate with both barriers must run again on a quiet machine, in the server.

| 500,000 lines, by account | Beside the rule, ms | Behind both barriers, ms |
|---|---|---|
| Two sums of fields | 402 | 160 |
| One formula | 424 | 162 |
| Five formulas with days | 559 | 304 |

**Why the Balance Sheet is three times faster than in Go.** The SQL does not do less: both databases have the same numbers of rows, each part of the statement is there, and the 14 rows are equal. The page that Go assembles from 14 rows is not in our time (see above).

**The parts below are an estimate.** The same statements ran on copies of the two databases, only the SQL, on a busy machine, two times. The times are the two medians with their prepare. "Go" is the SQLite of the Go engine, 3.53.3. "C" is the SQLite of Python, 3.53.4, and not that of the server, 3.50.2:

| SQLite | Database | Statement | ms |
|---|---|---|---|
| Go | Go, as it was | Go | 1,130, 1,138 |
| Go | Go, with `ANALYZE` | Go | 642, 651 |
| Go | Go, as it was | v1 | 868, 841 |
| Go | Go, with `ANALYZE` | v1 | 588, 602 |
| Go | v1 | v1 | 474, 502 |
| Go | v1, with no statistics | v1 | 759, 782 |
| C | Go, as it was | v1 | 476, 482 |
| C | Go, with `ANALYZE` | v1 | 285, 313 |
| C | v1 | v1 | 293, 210 |
| C | v1, with no statistics | v1 | 359, 326 |

1. **Statistics of the planner.** The database of Go had none for these tables. With them, the statement of Go takes about 0.65 s and not 1.13 s. In the database of v1 they save less: about 280 ms in the SQLite of Go, and 66 to 116 ms in C.
2. **SQLite in C** is 1.6 to 2.4 times faster for this statement than SQLite translated to Go.
3. **The new text of the statement** (no rule filter in each part, plain SQL and no Go functions) saves about 270 ms without statistics, and about 50 ms with them.
4. **The database of v1** (smaller tables, other indexes) saves about 100 ms in the SQLite of Go. The covering indexes alone save 31 ms in the window (363 against 332).

The parts overlap. The share of each part depends on the order in which they are changed, so no part is proved to be the largest. Not measured: the whole call of the Go engine on a database with statistics. Not proved: whether the database of an old installation has statistics. If it has them, the advantage of v1 is smaller than three times.

**The whole real call of a flat report (information, not the gate).** Measured one time on 2026-12-24 with the gate data, 500,000 lines, on a busy machine (load 23 to 29). The call loads, checks, compiles and runs a definition with 9 columns, two links, a param of accounts with its header line and a total. Whole call at the client, median of 20 (slowest):

| Case | Limit, ms | No idle runtime, ms | `--shared-idle-runtimes 1`, ms |
|---|---|---|---|
| Month of one account, 201 rows | 1,000 | 59 (64) | 68 (114) |
| Page of 200 rows of the year, all accounts, with its total | none | 1,457 (1,792) | 1,734 (2,857) |
| Empty call | | 34.7 (35.7) | 1.0 (40.1) |

- **The idle runtime did not help the report.** At this pin, Ferrobase keeps a runtime only when at most 8 of its 16 MiB are in use after the call. A counter in the module showed a new runtime for each report. So the two columns measure the same work, and their difference is only the load of the machine.
- **Memory of the call, of 16 MiB:** 6.3 MiB in a runtime with no report, 8.2 after the `import()` of the engine, 8.6 after the report of the month with its JSON. The import alone passes the 8 MiB. This was found with the largest number of blocks of 16 KiB that the same call could still take.
- **Planned at Ferrobase, not a fact at this pin:** 2 idle runtimes by default, and a runtime stays when its use is at most its loaded size and 4 MiB, where an `import()` raises the loaded size.

**The whole real call of a Balance Sheet and of a year with a running balance.** Measured on 2026-12-25 with the gate data, 500,000 lines, 10 calls each. The call loads, checks, compiles and runs the definition. Median (least to most), and the load of the machine:

| Case | Limit, ms | No idle runtime, ms | Load | `--shared-idle-runtimes 1`, ms | Load |
|---|---|---|---|---|---|
| Balance Sheet, two dates, first form | 2,000 | 2,997 (2,807 to 3,365) | 12 | 2,964 (2,878 to 3,553) | 12 |
| The same, the totals add up from the innermost groups | 2,000 | 2,681 (2,518 to 3,469) | 7.9 | 2,789 (2,684 to 3,011) | 11.7 |
| The same, and the lookups share one read | 2,000 | **1,462** (1,403 to 1,539) | 10.0 | **1,426** (1,399 to 1,498) | 9.3 |
| Year, all accounts, running balance, first form | 2,000 | 869 (795 to 968) | 9 | 770 (707 to 848) | 9 |
| The same, last form | 2,000 | **684** (664 to 789) | 9.0 | **766** (745 to 911) | 8.7 |

The last step has three parts: one read of the lines for the four lookups, each part of a row computed one time, and no index for the read of all lines up to a day. That read took about 190 ms without the index and 530 ms with it (count of the rows behind the barrier, in Node).

**What the gate does not say:**

- **The gate did not measure the load, the check and the compile of a report definition.** It ran recorded statements. The least time left is 805 ms (the year), so this work must stay far below it. For a flat report, see the whole real call above. A later test must time the other reports.
- Not measured: more than one reader at a time.
- Not measured: a reader who may read only a small part of a large table. In the main form one company has all rows, so the rule hides nothing.
- Not measured: Excel, the accrual form of the Balance Sheet, the General Ledger and the Transaction Detail.
- The reference of the Balance Sheet is not an answer of the Go engine. It is the recorded statement in another SQLite, with a copy of the four `tc_` functions. An error that is the same in the copy and in the new SQL does not show.
- Not proved: that the 12 to 14 µs for each row are only the crossing into the runtime.
- **SQLite 3.54.1 refuses the statement of the Balance Sheet** (`VIEWs and/or subqueries nested too deep`). By experiment, it counts each use of a CTE against a limit of 1,000. The SQLite of the server does not. So an update of SQLite in the server can stop this report.

**To repeat it:** check out commit `22eefb147`, the last one with the code of the gate (`docs/v1/reports-baseline/gate/` and `scripts/reports-gate.ts`). The scripts do not work with a later commit. `scratch/gate3` on the machine of the measurement has `turn.sh`, which takes the window, compares the answers and measures, and the scripts that make the statements. `scratch/gate3/spike` has a copy of all of it. The results are in `scratch/gate/turn-full-1224-095848`, and the output of the parts of the Balance Sheet in `scratch/gate3/why/output.txt`.

### The speed of the real route

`FERROBASE_BIN=<release build> node scripts/reports-speed.mjs` measures the routes `reports/run` and `reports/export` in a quiet window and prints the lines for the tables of this page. A time is the whole call at the client: the session, the check of the definition, the statements with the read rule, and the JSON or the file, to the last byte. It is the median of 5 calls after one warm-up call. `packages/core/server/internal/reports/speed.test.ts` has the cases and their limits. Without the script, it does not measure: it holds the list, and it runs each definition on 3,000 lines.

**The two exports** were measured on 2026-12-25 at 06:53, with a release build of the pin `6fcd7676a`:

| Case | Limit, ms | v1, median of 5, ms | Slowest, ms | Rows in the file | Load before the case |
|---|---|---|---|---|---|
| CSV, 500,000 lines | 5,000 | **2,264** | 2,286 | 47,836 | 3.7 |
| Excel, 500,000 lines | none | 4,334 | 4,353 | 47,838 | 4.5 |

- The load was 3.9 before the run and 4.1 after it. One slot of the machine was taken, not both, so this was not a quiet window.
- **The report is the one of "The engine: an export", with a period added.** The report of Go has no filter, and a file has at most 50,000 rows. The period 2025-03-01 to 2025-06-04 has 47,620 of the 500,000 lines. The ledger has 107 accounts.
- **There is no Go time for this case.** The nearest one is the CSV of a ledger of 48,000 lines (48,560 rows): 1,196 ms for the engine and 1,211 ms for the whole call, in the window of the speed gate. That ledger is about ten times smaller, so the two times are not a ratio of the engines. Go refused the Excel file of 48,000 lines after 60 s.
- Not measured: the memory peak, the time of each statement, and Linux.

**Files of about 48,000 rows from a ledger of 48,000 lines (information, not a measurement of speed).** These are single calls of `export/size.test.ts` on a busy machine. The load was not recorded. They are from before the change that made the parts of a file smaller for long texts:

| Report | CSV, s | Excel, s |
|---|---|---|
| 48,000 rows, 3 columns | 0.8 | 1.6 |
| 48,000 rows, 15 columns | 2.4 | 4.9 |
| 16,663 groups, 49,990 rows, 3 columns | 2.1 | 2.9 |
| Ledger with a running balance, 44,630 rows | 3.2 | 4.9 |

**The runs**, measured on 2026-12-25 at 06:59 with a release build of the pin `6fcd7676a`. The load was 5.8 to 8.1, so this was not a quiet window:

| Case | Limit, ms | v1, median of 5, ms | Slowest, ms |
|---|---|---|---|
| Trial Balance, 300 lines | 100 | 60 | 62 |
| Trial Balance, 3,000 lines | 70 | 62 | 64 |
| Trial Balance, 30,000 lines | 400 | 89 | 90 |
| Balance Sheet, 300 lines | 300 | 112 | 113 |
| Balance Sheet, 3,000 lines | 350 | 118 | 118 |
| Balance Sheet, 30,000 lines | 1,000 | 190 | 190 |
| Balance Sheet, 500,000 lines | 2,000 | 1,378 | 1,388 |
| Ledger, 60 accounts | none | 104 | 107 |
| Ledger, 200 accounts | none | 122 | 123 |
| Year with a running balance, 50,000 lines | 2,000 | 224 | 226 |
| Year with a running balance, 500,000 lines | 2,000 | 1,467 | 1,626 |
| One month of one account, 50,000 lines | 1,000 | 136 | 140 |
| One month of one account, 500,000 lines | 1,000 | 451 | 460 |

- The Trial Balance takes 60 ms with 300 lines and 62 ms with 3,000. So this is the fixed cost of a call, and not the work on the lines. For this reason the limit for 300 lines is 100 ms since 2026-12-25. It was 50 ms.
- Not measured: the first call after a start of the server, the network, the drawing in the client, more than one user at the same time, and Linux.

**After the engine reads a large statement in smaller parts**, measured on 2026-12-25 at 23:09 with a release build of the pin `fb8af7ebf`. Both slots of the machine were taken. The load was 5.1 to 6.4 for the change, and 3.9 to 4.6 for `v1` before it (`f46cac2d6`, at 22:17). Medians of 5, in ms:

| Case | Limit | Before | After |
|---|---|---|---|
| Trial Balance, 30,000 lines | 400 | 90 | 92 |
| Balance Sheet, 500,000 lines | 2,000 | 1,434 | 1,396 |
| Ledger, 200 accounts | none | 130 | 127 |
| Year with a running balance, 500,000 lines | 2,000 | 1,587 | 1,635 |
| One month of one account, 500,000 lines | 1,000 | 464 | 476 |
| CSV, 500,000 lines | 5,000 | 2,302 | 2,363 |
| Excel, 500,000 lines | none | 4,414 | 4,435 |

- The change costs at most 3%. Both columns are up to 11% above the table of the pin `6fcd7676a`. Nobody looked for the cause of that.

**At the pin `c3f57962b`**, measured on 2026-12-26 with a release build of it. Both slots of the machine were taken. The load was 7.3 to 10.8 before the change, and 5.5 to 7.3 after it. This pin puts a barrier on each collection whose rule hides rows, so no condition of a statement got to an index. The change gives the conditions to `read.table` as a filter ("A read rule that keeps the indexes" in `CONVERSION.md`). Medians of 5, in ms:

| Case | Limit | Pin `fb8af7ebf` | New pin, no change | New pin, with the filters |
|---|---|---|---|---|
| Trial Balance, 300 lines | 100 | 65 | 12 | 11 |
| Balance Sheet, 300 lines | 300 | 119 | 66 | 65 |
| Trial Balance, 3,000 lines | 70 | 68 | 16 | 14 |
| Balance Sheet, 3,000 lines | 350 | 127 | 73 | 72 |
| Trial Balance, 30,000 lines | 400 | 92 | 39 | 38 |
| Balance Sheet, 30,000 lines | 1,000 | 197 | 146 | 148 |
| Ledger, 60 accounts | none | 113 | 53 | 63 |
| Ledger, 200 accounts | none | 127 | 75 | 83 |
| Year with a running balance, 50,000 lines | 2,000 | 228 | 250 | 211 |
| One month of one account, 50,000 lines | 1,000 | 141 | 179 | 114 |
| Year with a running balance, 500,000 lines | 2,000 | 1,635 | **2,053**, does not pass | 1,645 |
| One month of one account, 500,000 lines | 1,000 | 476 | **1,478**, does not pass | 605 |
| Balance Sheet, 500,000 lines | 2,000 | 1,396 | 1,505 | 1,429 |
| CSV, 500,000 lines | 5,000 | 2,363 | 2,481 | 2,478 |
| Excel, 500,000 lines | none | 4,435 | 4,642 | 4,576 |

- The small reports are about 50 ms faster at this pin, which is not the work of the engine.
- The month stays slower than at the old pin. A join whose ids are not known before the statement reads the whole joined collection.

**At the pin `661dfb358`**, measured on 2026-12-30 with a release build of it, in the same way. The load was 6.6 to 4.3 for `v1` and 5.1 to 3.9 for the change. The change writes a sum in one subquery, and a statement reads only the values and the links that it uses. Medians of 5, in ms:

| Case | Limit | `v1` | With the change |
|---|---|---|---|
| Trial Balance, 300 lines | 100 | 12.2 | 11.7 |
| Balance Sheet, 300 lines | 300 | 67 | 67 |
| Trial Balance, 3,000 lines | 70 | 14.8 | 13.1 |
| Balance Sheet, 3,000 lines | 350 | 73 | 71 |
| Trial Balance, 30,000 lines | 400 | 40 | 39 |
| Balance Sheet, 30,000 lines | 1,000 | 152 | 151 |
| Ledger, 60 accounts | none | 62 | 63 |
| Ledger, 200 accounts | none | 87 | 88 |
| Year with a running balance, 50,000 lines | 2,000 | 203 | 195 |
| One month of one account, 50,000 lines | 1,000 | 107 | 112 |
| Year with a running balance, 500,000 lines | 2,000 | 1,611 | 1,485 |
| One month of one account, 500,000 lines | 1,000 | 608 | 563 |
| Balance Sheet, 500,000 lines | 2,000 | 1,415 | 1,415 |
| CSV, 500,000 lines | 5,000 | 2,534 | 2,335 |
| Excel, 500,000 lines | none | 4,597 | 4,352 |

**A PDF**, measured on 2026-12-30 at the same pin, in the same way, at a load of 6 to 10: the report of the CSV case for a shorter period, so 500,000 lines give about 6,200 rows of 6 columns. The median of 5 is 1,152 ms, and the slowest is 1,157 ms. It has no limit.

### Make the data again

`docs/v1/reports-baseline/` has all that is necessary (121 KB):

| File | What it is |
|---|---|
| `speed-core.patch` | for the tinycld repo at `f70f5a8d1251` |
| `speed-books.patch` | for the books repo at `1def4cb2dedf`; it also adds the `go.work` that joins the two server modules |
| `measure.sh`, `table.py` | the windows, the databases of books, and the table of a run |
| `whole.sh` | the whole call at a client |

The clones must have these names in one directory, because `go.work` and the tests use relative paths:

| Path | What it is |
|---|---|
| `go-bench/` | the tinycld repo with its patch |
| `books/` | the books repo with its patch |
| `tinycld/server/form_hosts.json` | the generated file of the form hosts. `pnpm run packages:generate` writes it in `server/` of a tinycld workspace that has the books package |
| `gate/` | an empty directory for the results |

The two core databases of the speed gate, with no window. `OUT` is the absolute path of a new directory:

```sh
mkdir -p "$OUT"/{gate,db,statements}
touch "$OUT"/gate/{export,screen}.{go,end}
cd go-bench/core/server && GOWORK=off go test -p 2 -c -o "$OUT/core.test" ./reports
cd reports
BASELINE_DIR=$OUT BASELINE_ID=export BASELINE_RUNS=1 BASELINE_LINES=48000 BASELINE_FORMATS=csv "$OUT/core.test" -test.run 'TestBaselineExport$'
BASELINE_DIR=$OUT BASELINE_ID=screen BASELINE_RUNS=1 BASELINE_LINES=500000 BASELINE_ACCOUNTS=107 "$OUT/core.test" -test.run 'TestBaselineScreen$'
```

All else is done by `measure.sh`. It needs `TREES` (the directory with the clones) and `HEAVY_LOCKS` (the directory in which the work on one machine takes its turns; an empty directory is sufficient on a machine with no other work). It works on macOS only.

| Command | Makes | Size | Time |
|---|---|---|---|
| `measure.sh core` | the times of the engine, and the databases and statements of the export and the screen runs, in `gate/<run>/db` and `statements` | 124 MB | 3 to 4 minutes |
| `measure.sh books-data` | the 19 databases of books, in `gate/books-data`, and the statements of the Balance Sheet, in `gate/<run>` | 5.1 GB | 26 minutes |
| `measure.sh books` | the times of books | none | 4 to 5 minutes |
| `measure.sh clean` | deletes `gate/books-data` | none | not run yet |
| `whole.sh` | the times of the whole call, from copies of the databases | none | 2 minutes |

`whole.sh` needs `OUT` (the absolute path of a new directory), `CORE_RUNS` (`gate/<run>/db` of `measure.sh core`), `BOOKS_DATA` (`gate/books-data`) and `TREES`. It does not wait for a quiet window.

New data has other random ids. So a new database needs the statements that were saved with it.
