// Package pkgconfig keeps a package command's own settings. A package command
// keeps its own small settings here, one file per package, beside core's
// config.toml.
package pkgconfig

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/BurntSushi/toml"

	"tinycld.org/cli/internal/config"
)

var namePattern = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

// coreName is core's own file; a package must not overwrite it.
const coreName = "config"

func path(name string) (string, error) {
	if !namePattern.MatchString(name) || name == coreName {
		return "", fmt.Errorf("invalid package config name %q", name)
	}
	return filepath.Join(config.Dir(), name+".toml"), nil
}

// Load reads <config dir>/<name>.toml into v. A missing file leaves v as it is.
func Load(name string, v any) error {
	p, err := path(name)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(p)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := toml.Unmarshal(data, v); err != nil {
		return fmt.Errorf("parse %s.toml: %w", name, err)
	}
	return nil
}

// Save writes v to <config dir>/<name>.toml: owner-only, temp file then rename.
func Save(name string, v any) error {
	if _, err := path(name); err != nil {
		return err
	}
	var buf strings.Builder
	if err := toml.NewEncoder(&buf).Encode(v); err != nil {
		return err
	}
	return config.WriteAtomic(config.Dir(), name+".toml", []byte(buf.String()))
}
