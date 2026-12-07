package reports

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

// refusingSource is the zoo's animals source that refuses a reader who names
// no pen.
func refusingSource() Source {
	src := zooAnimalsSource()
	src.Admit = func(_ core.App, reader *core.RequestInfo) error {
		if reader.Query["pen"] == "" {
			return &AdmitError{Status: http.StatusBadRequest, Message: "Choose a pen."}
		}
		return nil
	}
	return src
}

func TestRun_AdmitRefusesBeforeAnyRead(t *testing.T) {
	z := zooQueryApp(t)
	registerZooSource(t, refusingSource())
	res, err := Run(context.Background(), z.app, Request{Spec: zooSpec(t), Auth: z.recs["keeper"]})
	var refused *AdmitError
	if !errors.As(err, &refused) || refused.Status != http.StatusBadRequest {
		t.Fatalf("err = %v, want AdmitError 400", err)
	}
	if res != nil {
		t.Fatalf("a refused run answered %+v", res)
	}
	if _, err := Run(context.Background(), z.app, Request{Spec: zooSpec(t), Auth: z.recs["keeper"],
		Query: map[string]string{"pen": "north"}}); err != nil {
		t.Fatalf("with pen: %v", err)
	}
}

// A choice param's options source is asked too, when the base source admits
// every reader.
func TestAdmitAsksTheOptionSource(t *testing.T) {
	z := zooQueryApp(t)
	src := refusingSource()
	src.Key = "zoo.pens"
	registerZooSource(t, src)
	raw := strings.Replace(zooQuerySpec, `"optionsFrom":{"source":"zoo.animals"`, `"optionsFrom":{"source":"zoo.pens"`, 1)
	spec, _, err := Load([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	var refused *AdmitError
	_, err = ReadParamOptions(context.Background(), z.app, OptionsRequest{Spec: spec, Param: "animal", Auth: z.recs["keeper"]})
	if !errors.As(err, &refused) {
		t.Fatalf("options err = %v, want AdmitError", err)
	}
	if _, err := Run(context.Background(), z.app, Request{Spec: spec, Auth: z.recs["keeper"]}); !errors.As(err, &refused) {
		t.Fatalf("run err = %v, want AdmitError", err)
	}
}

func TestEndpoint_AnswersAnAdmitErrorWithItsStatus(t *testing.T) {
	z := zooQueryApp(t)
	registerZooSource(t, refusingSource())
	Register(z.app)
	token := z.token(t, "keeper")
	optionsBody := `{"spec":` + zooQuerySpec + `,"param":"animal"}`
	for _, c := range []struct {
		name, url, body string
		status          int
		want            string
	}{
		{"a run with no pen", "/api/reports/run", runBodyOf(zooQuerySpec), http.StatusBadRequest, `"message":"Choose a pen."`},
		{"a run with a pen", "/api/reports/run?pen=north", runBodyOf(zooQuerySpec), http.StatusOK, `"name":"lion"`},
		{"options with no pen", "/api/reports/param-options", optionsBody, http.StatusBadRequest, `"message":"Choose a pen."`},
		{"options with a pen", "/api/reports/param-options?pen=north", optionsBody, http.StatusOK, `"label":"lion"`},
	} {
		sc := tests.ApiScenario{
			Name: c.name, Method: http.MethodPost, URL: c.url,
			Body:                  strings.NewReader(c.body),
			Headers:               map[string]string{"Authorization": token},
			ExpectedStatus:        c.status,
			ExpectedContent:       []string{c.want},
			TestAppFactory:        func(testing.TB) *tests.TestApp { return z.app },
			DisableTestAppCleanup: true,
		}
		sc.Test(t)
	}
}
