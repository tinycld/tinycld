package coreserver

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/pkgterms"
)

type bundledPackage struct {
	Name         string `json:"name"`
	Slug         string `json:"slug"`
	Version      string `json:"version"`
	Icon         string `json:"icon"`
	Description  string `json:"description"`
	HasServer    bool   `json:"hasServer"`
	NavOrder     int    `json:"navOrder"`
	ManifestJSON string `json:"manifestJson"`
	// Source is the canonical git spec (e.g. `github:tinycld/mail`) the in-app
	// upgrader fetches newer versions from. Seeded into npm_package so a bundled
	// feature flows through the same version-discovery + version-change pipeline
	// as an installed package. Empty for rows the generator emits without a
	// source spec.
	Source string `json:"source"`
	// TermsVersion and TermsBody are the package's terms and conditions
	// (manifest `terms`), read by the generator. Both blank for a package
	// with no terms.
	TermsVersion string `json:"termsVersion,omitempty"`
	TermsBody    string `json:"termsBody,omitempty"`
}

// syncTerms stores a bundled package's terms text. The caller runs it only after
// the package's registry row saved. A failed terms save is logged, not fatal.
// After a failed save the stored text, if any, is the one of the last boot that
// saved.
func syncTerms(app core.App, pkg bundledPackage) {
	if err := pkgterms.Sync(app, pkg.Slug, pkg.TermsVersion, pkg.TermsBody); err != nil {
		srvLog.Error("failed to store package terms", "slug", pkg.Slug, "err", err)
	}
}

// embeddedBundledPackages is the bundled-packages.json compiled into a
// single-binary build (Options.BundledPackagesJSON). Such a binary runs from
// any cwd with no source tree beside it, so there is no file to find on disk;
// without this fallback it would seed no pkg_registry rows and ship with an
// empty app rail. A file on disk still wins when one exists, because an
// in-app install regenerates it (see findBundledPackagesJSON).
var embeddedBundledPackages []byte

// embeddedFormHosts is the form_hosts.json compiled into a single-binary
// build, set from Options.FormHostsJSON.
var embeddedFormHosts []byte

// loadBundledPackages reads bundled-packages.json from disk, else from the
// embedded copy. Neither present is not an error: a dev tree before the first
// generate has none.
func loadBundledPackages() ([]bundledPackage, error) {
	jsonPath := findBundledPackagesJSON()
	if jsonPath == "" {
		if len(embeddedBundledPackages) == 0 {
			return nil, nil
		}
		return parseBundledPackages(embeddedBundledPackages, "embedded bundled-packages.json")
	}
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", jsonPath, err)
	}
	return parseBundledPackages(data, jsonPath)
}

func parseBundledPackages(data []byte, source string) ([]bundledPackage, error) {
	var packages []bundledPackage
	if err := json.Unmarshal(data, &packages); err != nil {
		return nil, fmt.Errorf("parse %s: %w", source, err)
	}
	return packages, nil
}

// bundledSlugSet is the set of slugs compiled into this build.
func bundledSlugSet() map[string]bool {
	packages, err := loadBundledPackages()
	if err != nil {
		srvLog.Error("failed to load bundled packages", "err", err)
	}
	set := make(map[string]bool, len(packages))
	for _, pkg := range packages {
		set[pkg.Slug] = true
	}
	return set
}

func SyncBundledPackages(app core.App) {
	packages, err := loadBundledPackages()
	if err != nil {
		srvLog.Error("failed to load bundled packages", "err", err)
		return
	}
	if packages == nil {
		srvLog.Info("bundled-packages.json not found, skipping sync")
		return
	}

	collection, err := app.FindCollectionByNameOrId("pkg_registry")
	if err != nil {
		srvLog.Error("pkg_registry collection not found", "err", err)
		return
	}

	// Build a set of bundled slugs
	bundledSlugs := make(map[string]bool, len(packages))
	for _, pkg := range packages {
		bundledSlugs[pkg.Slug] = true
	}

	// Upsert each bundled package
	for _, pkg := range packages {
		existing, err := app.FindFirstRecordByFilter(
			"pkg_registry",
			"slug = {:slug}",
			map[string]any{"slug": pkg.Slug},
		)

		if err != nil {
			// Create new record
			record := core.NewRecord(collection)
			record.Set("name", pkg.Name)
			record.Set("slug", pkg.Slug)
			record.Set("version", pkg.Version)
			record.Set("icon", pkg.Icon)
			record.Set("description", pkg.Description)
			record.Set("has_server", pkg.HasServer)
			record.Set("nav_order", pkg.NavOrder)
			record.Set("status", "bundled")
			// npm_package is the upgrade source spec. With it set, handleVersions
			// stops short-circuiting on empty spec and discovers git tags, which
			// lights up the version picker + the version-change pipeline for this
			// bundled feature. Left unset only for rows the generator emits with no source spec.
			if pkg.Source != "" {
				record.Set("npm_package", pkg.Source)
			}
			// manifest_json feeds the version-management compatibility solver
			// (peerVersions). Keep it in sync with the installed-package path
			// (upsertPkgRegistry), which stores the full manifest here.
			if pkg.ManifestJSON != "" {
				record.Set("manifest_json", pkg.ManifestJSON)
			}
			// A new package with terms starts pending: terms_accepted_version
			// is blank until the owner accepts.
			record.Set(pkgterms.FieldTermsVersion, pkg.TermsVersion)
			if err := app.Save(record); err != nil {
				srvLog.Error("failed to create bundled package registry row", "slug", pkg.Slug, "err", err)
				continue
			}
			syncTerms(app, pkg)
			continue
		}

		// Update existing bundled record. version tracks bundled-packages.json,
		// which the generator re-emits from the on-disk member after an in-app
		// upgrade (regenerateWiring) — so the seed file stays authoritative and a
		// redeploy correctly reconciles the version either way.
		existing.Set("name", pkg.Name)
		existing.Set("version", pkg.Version)
		existing.Set("icon", pkg.Icon)
		existing.Set("description", pkg.Description)
		existing.Set("has_server", pkg.HasServer)
		existing.Set("nav_order", pkg.NavOrder)
		// Backfill the upgrade source onto already-seeded rows (which predate the
		// source field and so carry an empty npm_package). Only when empty: once a
		// row has a spec — whether from a prior backfill or an in-app upgrade that
		// pinned `#<tag>` — leave it alone so we don't clobber the resolved source.
		if pkg.Source != "" && existing.GetString("npm_package") == "" {
			existing.Set("npm_package", pkg.Source)
		}
		if pkg.ManifestJSON != "" {
			existing.Set("manifest_json", pkg.ManifestJSON)
		}
		// terms_accepted_version is never written here: a new terms version
		// then differs from it, and the package is pending again.
		existing.Set(pkgterms.FieldTermsVersion, pkg.TermsVersion)
		if err := app.Save(existing); err != nil {
			srvLog.Error("failed to update bundled package registry row", "slug", pkg.Slug, "err", err)
			continue
		}
		syncTerms(app, pkg)
	}

	// Mark removed bundled packages as disabled
	allRecords, err := app.FindRecordsByFilter(
		"pkg_registry",
		"status = 'bundled'",
		"",
		0,
		0,
	)
	if err != nil {
		return
	}

	for _, record := range allRecords {
		slug := record.GetString("slug")
		if !bundledSlugs[slug] {
			record.Set("status", "disabled")
			if err := app.Save(record); err != nil {
				srvLog.Error("failed to disable removed bundled package", "slug", slug, "err", err)
			}
		}
	}

	srvLog.Info("synced bundled packages", "count", len(packages))
}

// findBundledPackagesJSON locates the seed file, preferring the GENERATOR'S
// OUTPUT over any copy derived from it.
//
// There are two copies at runtime and only one of them is regenerated:
//
//   - server/bundled-packages.json is written by `pnpm run packages:generate`
//     (scripts/generate.ts), which an in-app package install re-runs on every
//     rebuild. It is always current.
//   - a sibling copy next to the binary is placed ONCE at image-build time
//     (tinycld/Dockerfile, deploy/bare-metal/build.sh) because the entrypoint
//     runs the binary with cwd = tinycld/, one level above server/.
//
// Ordering matters because the entrypoint's cwd makes the bare relative path
// resolve to that never-refreshed sibling. Preferring it meant every in-app
// install read a frozen pre-install file: SyncBundledPackages never saw the
// newly installed slug, so it never created the pkg_registry row and the
// package stayed invisible in the UI despite installing correctly. Checking
// server/ first means the fresher file always wins, while the sibling copy
// still serves layouts where server/ isn't reachable.
//
// The bare "bundled-packages.json" stays LAST-but-one so dev (cwd = server/)
// still resolves, and remains a valid fallback for the packaged layout.
func findBundledPackagesJSON() string {
	candidates := []string{
		// The generator's own output, reached from the two cwds the binary runs
		// under: tinycld/ (entrypoint) and server/ (dev).
		"server/bundled-packages.json",
		"../server/bundled-packages.json",
		// Derived copies: current only as of the last image build.
		"bundled-packages.json",
		filepath.Join(filepath.Dir(os.Args[0]), "bundled-packages.json"),
	}
	for _, p := range candidates {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}
