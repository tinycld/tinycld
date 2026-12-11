package jsvm

// Fork-only behavior of the jsvm plugin. The upstream files (jsvm.go,
// binds.go, pool.go) only call into this file, so that an upstream merge
// touches as few of our lines as possible. See third_party/pocketbase/FORK.md.

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/plugins/jsvm/internal/nodejs/require"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/template"
	"github.com/grafana/sobek"
)

// defaultSandboxExecTimeout is generous for real package code — hook farms
// compile in milliseconds and a handler runs in well under a second — while
// still turning a deliberate wedge into a classifiable error. A migration's
// up or down run has its own, larger default: defaultSandboxMigrationTimeout.
const defaultSandboxExecTimeout = 30 * time.Second

// execTimeout resolves the effective per-execution budget from the config.
func (p *plugin) execTimeout() time.Duration {
	switch {
	case p.config.ExecTimeout > 0:
		return p.config.ExecTimeout
	case p.config.ExecTimeout < 0:
		return 0
	case p.config.Sandboxed:
		return defaultSandboxExecTimeout
	default:
		return 0 // stock single-app behavior: trusted code, no budget
	}
}

// defaultSandboxMigrationTimeout is the budget of one migration's up or down
// run when no ExecTimeout is set. It is far above the hook budget on purpose:
// a hook must be fast, a migration runs one time.
//
// It is a workaround for the cost of a collection save, to be removed or
// lowered when the data layer rework makes that cost small. Measured
// 2026-12-11 with the books package (63 migrations, 91 collections and many
// views), on an empty database:
//
//   - a 2010 Xeon X5650: 1m51s in all; the three migrations that save about
//     75 collections each took 31s, 22s and 21s.
//   - an Apple-silicon laptop: 14.5s in all; the same three took 4.1s, 2.9s
//     and 2.7s.
//
// The time is CPU in the collection save and does not depend on the rows: the
// disk (tmpfs against RAID) made no difference, and a database with data and
// the collections of nine more packages added 12%. Of one save, by CPU
// profile: 46% is resaveViewsWithChangedFields, which computes the fields of
// EVERY view collection again from its SQL after EACH collection save; 22% is
// SyncRecordTableSchema (ALTER TABLE, then a drop and create of each index,
// each of which makes SQLite parse the schema again); 15% is
// ReloadCachedCollections, which reads and parses every collection again. So
// a migration's time grows with (collections it saves) x (views in the app).
// The cure is to do the view pass and the reload one time for each migration,
// not one time for each save.
const defaultSandboxMigrationTimeout = 10 * time.Minute

// migrationExecTimeout is the budget of one migration's up or down run. A
// configured ExecTimeout bounds it as it bounds every other execution; only
// the sandbox default is larger for a migration.
func (p *plugin) migrationExecTimeout() time.Duration {
	if p.config.ExecTimeout == 0 && p.config.Sandboxed {
		return defaultSandboxMigrationTimeout
	}
	return p.execTimeout()
}

// runBudgeted executes fn with a wall-clock budget on vm. The interrupt is
// cleared afterwards either way, so a pooled VM that overran once is usable
// for the next invocation.
func runBudgeted(vm *sobek.Runtime, budget time.Duration, fn func() error) error {
	if budget <= 0 {
		return fn()
	}
	timer := time.AfterFunc(budget, func() {
		vm.Interrupt(fmt.Sprintf("JS execution exceeded the %s budget", budget))
	})
	defer func() {
		timer.Stop()
		vm.ClearInterrupt()
	}()
	return fn()
}

// poolOptions carries the fork's settings for an executor pool.
type poolOptions struct {
	// budget bounds each run's execution (see Config.ExecTimeout); 0 = none.
	// Without it a single runaway handler occupies its executor forever, and
	// pool-size runaways wedge every hook in the app.
	budget time.Duration

	// programs is the optional shared compiler (see Config.ProgramSource).
	programs ProgramSource
}

func (p *plugin) poolOptions() poolOptions {
	return poolOptions{budget: p.execTimeout(), programs: p.config.ProgramSource}
}

// run executes call on vm within the pool's budget.
func (o poolOptions) run(vm *sobek.Runtime, call func(vm *sobek.Runtime) error) error {
	return runBudgeted(vm, o.budget, func() error { return call(vm) })
}

// mustCompile compiles a wrapped callback program in strict mode, through the
// pool's ProgramSource when one is set. It panics on error, like the
// sobek.MustCompile call it replaces. A nil pool compiles directly.
func (p *vmsPool) mustCompile(src string) *sobek.Program {
	var programs ProgramSource
	if p != nil {
		programs = p.tinycld.programs
	}
	pr, err := compileProgram(programs, src, true)
	if err != nil {
		panic(err)
	}
	return pr
}

// loaderInit runs the OnLoaderInit callback. Registration must happen exactly
// once, so it runs on the loader rather than in sharedBinds/OnInit (which fire
// per VM).
func (p *plugin) loaderInit(loader *sobek.Runtime, executors *vmsPool) {
	if p.config.OnLoaderInit != nil {
		p.config.OnLoaderInit(loader, p.newCompiler(executors))
	}
}

// runHookFile executes a hook file's top-level code on the loader. It compiles
// through the optional ProgramSource, in sloppy mode (strict=false) to match
// RunScript semantics, and within the execution budget so that a hostile hook
// file's top-level spin fails THIS load rather than wedging the app's boot.
func (p *plugin) runHookFile(loader *sobek.Runtime, content string) (sobek.Value, error) {
	prog, err := p.compile(content, false)
	if err != nil {
		return nil, err
	}
	var res sobek.Value
	err = runBudgeted(loader, p.execTimeout(), func() error {
		var rerr error
		res, rerr = loader.RunProgram(prog)
		return rerr
	})
	return res, err
}

// runScript executes a migration file's top-level code within the budget.
func (p *plugin) runScript(vm *sobek.Runtime, content string) (sobek.Value, error) {
	var res sobek.Value
	err := runBudgeted(vm, p.execTimeout(), func() error {
		var rerr error
		res, rerr = vm.RunScript(defaultScriptPath, content)
		return rerr
	})
	return res, err
}

// migrationsTarget is the list a migration file registers into:
// Config.MigrationsList when set, the app's own list (core.OwnAppMigrations)
// otherwise.
func (p *plugin) migrationsTarget() *core.MigrationsList {
	if p.config.MigrationsList != nil {
		return p.config.MigrationsList
	}
	return core.OwnAppMigrations(p.app)
}

// migrationFiles loads the migration sources from MigrationsFS or
// MigrationsDir, transformed for the JS engine.
func (p *plugin) migrationFiles() (map[string][]byte, error) {
	if p.config.MigrationsFS != nil {
		return transformFiles(filesContentFS(p.config.MigrationsFS, p.config.MigrationsFilesPattern))
	}
	return transformFiles(filesContent(p.config.MigrationsDir, p.config.MigrationsFilesPattern))
}

// hookFiles loads the hook sources from HooksFS or HooksDir, transformed for
// the JS engine.
func (p *plugin) hookFiles() (map[string][]byte, error) {
	if p.config.HooksFS != nil {
		return transformFiles(filesContentFS(p.config.HooksFS, p.config.HooksFilesPattern))
	}
	return transformFiles(filesContent(p.config.HooksDir, p.config.HooksFilesPattern))
}

// typesDirectiveTargets returns the hook files that may get the types
// reference directive prepended. The prepend writes to HooksDir, so with
// HooksFS set there are none: HooksDir is then empty and the names would
// resolve against the process working directory.
func (p *plugin) typesDirectiveTargets(files map[string][]byte) map[string][]byte {
	if p.config.HooksFS != nil {
		return nil
	}
	return files
}

// transformFiles runs transformSource over every loaded file.
func transformFiles(files map[string][]byte, err error) (map[string][]byte, error) {
	if err != nil {
		return nil, err
	}
	for name, raw := range files {
		transformed, err := transformSource(name, raw)
		if err != nil {
			return nil, err
		}
		files[name] = transformed
	}
	return files, nil
}

// filesContentFS is filesContent over an fs.FS. It deliberately mirrors that
// function's contract — non-recursive, pattern-filtered, keyed by base
// filename — so a caller can swap the source without any behavioral
// difference. A missing or empty FS yields an empty map, matching
// filesContent's ErrNotExist handling.
func filesContentFS(fsys fs.FS, pattern string) (map[string][]byte, error) {
	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return map[string][]byte{}, nil
		}
		return nil, err
	}

	var exp *regexp.Regexp
	if pattern != "" {
		if exp, err = regexp.Compile(pattern); err != nil {
			return nil, err
		}
	}

	result := map[string][]byte{}

	for _, f := range entries {
		if f.IsDir() || (exp != nil && !exp.MatchString(f.Name())) {
			continue
		}

		raw, err := fs.ReadFile(fsys, f.Name())
		if err != nil {
			return nil, err
		}
		result[f.Name()] = raw
	}

	return result, nil
}

// newRequireRegistry builds the require registry for a plugin's VMs. When
// sandboxed it installs a loader that refuses every file-based require (native
// modules like process/console/buffer bypass the loader and still work), so
// untrusted code cannot require an arbitrary host path to read/execute a file.
//
// Otherwise a relative require resolves from hooksDir, the app's own hooks
// directory, and a bare module name is looked up in hooksDir/node_modules
// first. Upstream names every hook and migration program as a file in the
// working directory (defaultScriptPath), so "./lib.js" resolved from wherever
// the process started: the same file for every app in the process.
func (p *plugin) newRequireRegistry(hooksDir string) *require.Registry {
	if p.config.Sandboxed {
		return require.NewRegistryWithLoader(func(string) ([]byte, error) {
			return nil, require.ModuleFileDoesNotExistError
		})
	}
	return require.NewRegistry(
		require.WithPathResolver(hooksDirResolver(hooksDir)),
		require.WithGlobalFolders(filepath.Join(hooksDir, "node_modules")),
	)
}

// hooksDirResolver resolves against hooksDir a require made from a hook or
// migration program, whose module path is the working directory, and resolves
// a require made from a required module as usual.
func hooksDirResolver(hooksDir string) require.PathResolver {
	scriptDir := filepath.Dir(defaultScriptPath)
	return func(base, path string) string {
		if base == scriptDir {
			base = hooksDir
		}
		return require.DefaultPathResolver(base, path)
	}
}

// bindHostAccess installs the host-capability bindings ($os, $filepath,
// $http, $filesystem). When sandboxed it withholds them and scrubs the
// process shim instead.
func (p *plugin) bindHostAccess(vm *sobek.Runtime) {
	if p.config.Sandboxed {
		scrubProcess(vm)
		return
	}
	BindOS(vm)
	BindFilepath(vm)
	BindHTTP(vm)
	BindFilesystem(vm)
}

// bindApis installs $apis. When sandboxed $apis.static is removed: it serves
// an author-chosen host directory (os.DirFS on an arbitrary path), which is a
// raw filesystem read.
func (p *plugin) bindApis(vm *sobek.Runtime) {
	if p.config.Sandboxed {
		BindApisSandboxed(vm)
		return
	}
	BindApis(vm)
}

// BindApisSandboxed registers the $apis helpers safe for untrusted code —
// everything BindApis provides EXCEPT $apis.static (a raw filesystem read).
func BindApisSandboxed(vm *sobek.Runtime) {
	BindApis(vm)
	if obj, ok := vm.Get("$apis").(*sobek.Object); ok {
		if err := obj.Delete("static"); err != nil {
			panic(err)
		}
	}
}

// setTemplate installs $template. When sandboxed, only loadString (pure,
// in-memory) is exposed — loadFiles/loadFS read host files and are withheld.
func (p *plugin) setTemplate(vm *sobek.Runtime, reg *template.Registry) {
	if !p.config.Sandboxed {
		vm.Set("$template", reg)
		return
	}
	obj := vm.NewObject()
	obj.Set("loadString", reg.LoadString)
	vm.Set("$template", obj)
}

// scrubProcess replaces the node-compat process.env / process.argv on a
// sandboxed VM with an empty object / empty array, so untrusted code cannot read
// host environment variables or argv through the process shim after
// $os.getenv has been withheld.
func scrubProcess(vm *sobek.Runtime) {
	proc := vm.Get("process")
	obj, ok := proc.(*sobek.Object)
	if !ok || obj == nil {
		return // process shim absent; nothing to scrub
	}
	_ = obj.Set("env", vm.NewObject())
	_ = obj.Set("argv", vm.NewArray())
}
