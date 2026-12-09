package reports

import (
	"context"
	"reflect"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/rlstest"
)

// zooQuerySpec lists the animals by name, with a choice param whose options
// come from the same source.
const zooQuerySpec = `{"version":4,"source":"zoo.animals",
	"params":[{"id":"animal","type":"choice","optionsFrom":{"source":"zoo.animals","value":[{"field":"id"}],"label":[{"field":"name"}]}}],
	"columns":[{"id":"name","path":[{"field":"name"}]}],
	"sort":[{"col":"name"}]}`

// zooQueryApp is a zoo whose animals' list rule reads the query string: with
// no ?pen= a reader lists every animal, with one only that pen's. keeper is
// its one reader.
func zooQueryApp(t *testing.T) *zoo {
	t.Helper()
	ResetForTesting()
	t.Cleanup(ResetForTesting)
	z := &zoo{app: rlstest.NewAssembledApp(t), recs: map[string]*core.Record{}}
	animals := core.NewBaseCollection("zoo_animals")
	animals.ListRule = rule(`@request.auth.id != "" && (@request.query.pen = "" || pen = @request.query.pen)`)
	animals.ViewRule = animals.ListRule
	animals.Fields.Add(&core.TextField{Name: "name"}, &core.TextField{Name: "pen"})
	z.save(t, animals)
	z.user(t, "keeper")
	z.rec(t, "lion", "zoo_animals", map[string]any{"name": "lion", "pen": "north"})
	z.rec(t, "seal", "zoo_animals", map[string]any{"name": "seal", "pen": "south"})
	registerZooSource(t, zooAnimalsSource())
	return z
}

func zooAnimalsSource() Source {
	return Source{
		Key: "zoo.animals", Collection: "zoo_animals", Label: "Animals",
		Fields: []Field{
			{Key: "name", Label: "Name", Type: Text, Aggregates: MinMax},
			{Key: "pen", Label: "Pen", Type: Text},
		},
	}
}

func registerZooSource(t *testing.T, src Source) {
	t.Helper()
	RegisterSource(src)
}

func zooSpec(t *testing.T) *Spec {
	t.Helper()
	spec, _, err := Load([]byte(zooQuerySpec))
	if err != nil {
		t.Fatal(err)
	}
	return spec
}

func runZoo(t *testing.T, z *zoo, query map[string]string) *Result {
	t.Helper()
	res, err := Run(context.Background(), z.app, Request{Spec: zooSpec(t), Auth: z.recs["keeper"], Query: query})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

// names are the detail rows' names, in row order.
func names(res *Result) []string {
	out := []string{}
	for _, row := range res.Rows {
		if row.Kind == KindDetail {
			out = append(out, row.Cells["name"].(string))
		}
	}
	return out
}

func TestRun_RulesReadTheQueryString(t *testing.T) {
	z := zooQueryApp(t)
	all := runZoo(t, z, nil)
	if got := names(all); !reflect.DeepEqual(got, []string{"lion", "seal"}) {
		t.Fatalf("no query: %v", got)
	}
	north := runZoo(t, z, map[string]string{"pen": "north"})
	if got := names(north); !reflect.DeepEqual(got, []string{"lion"}) {
		t.Fatalf("pen=north: %v", got)
	}
}
