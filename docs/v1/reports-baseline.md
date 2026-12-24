# Reports: the results of the Go engine

The report engine of the Go server gave these results. The TypeScript engine must give the same results. This page tells you the form of the files, how to make them again, and which Go tests have no result here.

The files are in `packages/core/server/internal/reports/corpus/`. They hold 2,989 cases and the ledger runs. The size is 4.4 MB. A script writes them: do not edit them by hand.

## The files

| File | Cases | What the reports use |
|---|---|---|
| `flat.json` | 478 | Rows, filters, sorts, links and parameters |
| `groups.json` | 917 | Group levels, totals, openings, fills and rollups |
| `formulas.json` | 1,327 | Formulas and lookups |
| `pivot.json` | 67 | Pivot columns |
| `layout.json` | 148 | Sections and rows of a statement |
| `nest.json` | 28 | Nested child rows |
| `drill.json` | 24 | Cells and rows that open another report |
| `ledger/*.json` | 27 runs | A balance report over many accounts, and three statements |

A case is in the file of the last part of the engine that it needs. The order is: flat, groups, formulas, pivot, layout, nest, drill. So a case of `layout.json` can also have groups and formulas.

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

A packed row is `[n, value, value, …]`. The number `n` is the position of its property names in `keys`. The property `cells` of a result row is packed in the same way.

A case has these properties:

| Property | Contents |
|---|---|
| `name` | The name of the Go test. ` #2` is the second case of that test. |
| `fixture`, `spec` | Names in `fixtures` and `specs`. |
| `user` | The name of the reader in `users` of the fixture. |
| `params`, `options` | The input of the run. An empty `expand` or `collapse` is not the same as none. |
| `cursor` | `{ area, case }`: the run starts at `page.next` of that case. `{ text }`: the run gets this bad cursor. |
| `limits` | The limits of the engine that the test changed: `rowCap`, `foldCap`, `pageSize`, `maxPage`, `lookupColumns`. |
| `hooks` | A number in `parts`. It has the answers of the functions of a source (`currency`, `fiscalStartMonth`, `heading`) in this run. A function that the run did not call is not there. |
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

### Values that are not the values of Go

- **Dates.** A field of the type `date` or `autodate` is in milliseconds (UTC) in the rows of `records`. A blank date is `null`. In a result, each text that is a full date and time of PocketBase (`2026-03-01 08:00:00.000Z`) is also in milliseconds. This occurs only in the cells and in the `label` of a row. A `label` is a text, so it has the milliseconds as a text.
- **Days.** A day (`2026-03-01`) stays a text, in a row, in a parameter and in a result.
- **Yes and no.** A field of the type `bool` is `true` or `false`.
- **Large whole numbers.** A whole number over 2^53 is `{ "$int": "9007199254740993" }`, because JavaScript cannot hold it. Two tests have such results: `TestAnAmountParamValueIsChecked` and `TestRunTotalsMoneyExactly`.
- **A number that is too large.** One definition has the number `1e400`. `JSON.parse` gives `Infinity` for it.
- **`topics`.** The list has the form of the Go server (`collection/<name>`). The TypeScript engine gives names of collections: compare the names.
- **Left out.** The password and the token key of a user, the creation times of the collections of core, and fields of these collections that are empty in each row.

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

- `keys` and `rows` have the packed form of the other files. `columns` has the lists of columns.
- A run has `params`, `options`, `sha256` and `pages`. A page has `Result` and `Cursor`, as in `ledgerCanonical`.
- An id of a record of the fixture is its key in angle brackets, for example `<ann>`. `keys` of the fixture has the id of each key. The dates are days, as texts.
- `Cursor` is the decoded cursor of Go. It is there so that the hash is correct. Do not compare it with a cursor of the TypeScript engine.

`sha256` is the hash of the canonical text of all the pages of a run. The canonical text is `JSON.stringify(pages, null, 1)` with the rows and the columns in their places, and with `\u003cCursor\u003e` for the text `<Cursor>`. The 24 hashes of `n60`, `n200` and `mixed45` are equal to the hashes in `testdata/ledger_scale.golden.json`. The statements have no hash in that file.

## Make the files again

The recorder is a patch of the Go tests. It is not in this repo. The person who has the workspace of this lane has it: `scratch/corpus.patch`. It changes only test files.

1. Clone the `main` branch in a new directory. The files come from the commit `f70f5a8d1251`.
2. Apply the patch: `git apply corpus.patch`.
3. In `core/server`, run `REPORTS_CORPUS=<new directory> go test -p 2 -parallel 4 -count 1 ./reports/ -timeout 30m`.
4. Copy the new directory to `packages/core/server/internal/reports/corpus/`.

The recorder also writes `<new directory>-report.json`. It has the number of cases for each test file, and each run that was left out with the reason.

## Runs that are left out

The tests below made a run that is not in the files. Some of these tests also have other runs that are in the files.

| Reason | Tests |
|---|---|
| A fault that the test puts in the engine | `TestAFailedRuleProbeFailsTheRun`, `TestAFailedValuesQueryFailsTheRun` |
| A source, definition, parameter or option of more than 30,000 bytes | `TestASelectInAListIsBound`, `TestASelectWithManyOptionsShowsItsLabels`, `TestCellsManyReadersOfARowWithASmallCell`, `TestCollapseTakesAtMostTheFoldCapOfKeys`, `TestExpandTakesTheFoldCapOfTheDeepestKeys`, `TestThousandsOfExpandedKeysRun` |
| A time limit | `TestARuleProbeIsUnderTheRunTimeLimit`, `TestARunThatFailsEndsItsReadTransaction`, `TestRunStopsAtTheTimeLimit` |
| More than 1,000 rows in the fixture | `TestABalanceShapedReportOverTwoThousandLinesSearchesLinesPerRow`, `TestAGroupedPageHoldsAtMostAThousandRows`, `TestAGroupedRunOfAUnionWithManyOpenGroupsReadsItsRowsOnce`, `TestAGroupedRunOfManyOpenGroupsReadsItsDetailsOnce`, `TestASelectEqualToATextIsServedByTheColumnIndex`, `TestASelectInAListIsPreparedOnceWithoutStatistics`, `TestASelectInAListIsServedByTheColumnIndex`, `TestASixThousandGroupReportReturnsEveryGroup`, `TestASixThousandRowGroupedReportPagesToItsEnd`, `TestAnOpenedGroupIsReadByItsLinkIndex` |

These runs are also left out:

- 86 tests and subtests run an old form of the SQL (`legacy.go`) and compare it with the new form. The new form has a case. The TypeScript engine has no old form.
- The fuzz test has its first 5 seeds here. Task 10 ports the test with all its seeds.

## Go tests with no case

1,263 Go tests are in the files of `core/server/reports`. 535 of them have no case. The task in the first column ports them. `orderedrows_test.go` is not in the table, because it tests a helper of the Go tests.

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

The next part of this task fills this section.
