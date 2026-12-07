package reports

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// A field mask (core.SetFieldMask) hides a column from a reader's filters and
// sorts. The report engine reads stored columns and runs no enrich hook, so a
// source that reads a masked column would show the hidden value: CheckSources
// refuses it.

func maskZooColumn(t *testing.T, z *zoo, collection, field string) {
	t.Helper()
	mask := core.FieldMask{Condition: `owner = @request.auth.id`, Value: ""}
	if err := core.SetFieldMask(z.app, collection, field, mask); err != nil {
		t.Fatal(err)
	}
}

func requireRefused(t *testing.T, z *zoo, key, want string) {
	t.Helper()
	reason, bad := Refused(z.app)[key]
	if !bad {
		t.Fatalf("source %q is not refused", key)
	}
	if !strings.Contains(reason, want) {
		t.Fatalf("source %q refused for %q, want it to name %q", key, reason, want)
	}
}

func TestASourceFieldOnAMaskedColumnIsRefused(t *testing.T) {
	z := newZoo(t)
	maskZooColumn(t, z, "zoo_animals", "species")

	err := CheckSources(z.app)
	if err == nil || !strings.Contains(err.Error(), "field mask") {
		t.Fatalf("CheckSources = %v, want a field mask refusal", err)
	}
	requireRefused(t, z, "zoo.animals", `field "species": column "species" of "zoo_animals" has a field mask`)

	// A source that does not read the column keeps working.
	if _, bad := Refused(z.app)["zoo.people"]; bad {
		t.Error("zoo.people was refused, but it reads no masked column")
	}
}

func TestALinkOnAMaskedRelationIsRefused(t *testing.T) {
	z := newZoo(t)
	maskZooColumn(t, z, "zoo_feedings", "animal")

	if err := CheckSources(z.app); err == nil {
		t.Fatal("CheckSources refused nothing")
	}
	// The to-one link of feedings and the to-many link of animals both
	// follow zoo_feedings.animal.
	requireRefused(t, z, "zoo.feedings", `link "animal": column "animal" of "zoo_feedings" has a field mask`)
	requireRefused(t, z, "zoo.animals", `link "feedings": column "animal" of "zoo_feedings" has a field mask`)
}

func TestAMaskOnAColumnNoSourceReadsRefusesNothing(t *testing.T) {
	z := newZoo(t)
	maskZooColumn(t, z, "zoo_animals", "secret")

	if err := CheckSources(z.app); err != nil {
		t.Fatalf("CheckSources: %v", err)
	}
}
