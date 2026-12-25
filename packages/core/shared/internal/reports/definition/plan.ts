import type { FieldType } from '@tinycld/core/shared/internal/reports/types'
import type {
    OptionsFrom,
    ParamDef,
    ReportSpec,
    SpecColumn,
    SpecDrill,
    SpecGroup,
    SpecNode,
} from './schema'
import type { SourceDefinition, SourceField, SourceLink, SourceMap } from './sources'

// A checked definition, with the columns and groups that its parts name. The engine compiles this. The formulas are as the user
// wrote them: the checks proved that each of their names exists and that their types agree, but do not keep what they found,
// because it takes too much of the memory of a call. So the compiler binds the paths in a formula, and finds its type, again.

export interface Hop {
    link: SourceLink
    from: SourceDefinition
    to: SourceDefinition
    /** How a column reads the rows of a toMany link. */
    mode?: 'aggregate' | 'nest'
    /** A row with no linked row is left out. */
    required: boolean
}

export interface BoundPath {
    hops: Hop[]
    field: SourceField
    /** The source that has the field. */
    source: SourceDefinition
    /** The source whose record ids the path gives: of its last link, or of the field `id`. */
    target?: SourceDefinition
    /** The path ends with a link, not with the field `id`. */
    endsAtLink: boolean
}

/** Two paths with an equal key read the same linked rows. */
export const hopsKey = (hops: readonly Hop[]) =>
    hops.map(hop => (hop.required ? `${hop.link.key}!` : hop.link.key)).join('/')

export interface ColumnPlan {
    column: SpecColumn
    /** The path of the column in the definition. */
    at: string
    /** Absent for a column with a formula. */
    path?: BoundPath
    /** The place in the hops of the toMany link that the column totals, or -1. */
    totalHop: number
    /** 1 for the first level of child rows, 0 for a column that is not on a child row. */
    nest: number
    /** The decimals of an average. */
    scale: number
    /** The column has no cell on the group levels above this one. 0: it has a cell on each level. */
    blankLevel: number
    /** As `blankLevel`, with the columns that its formulas read. */
    blankReadLevel: number
    /** The cell of the column on a group is a figure over the rows of the group. */
    totalsRows: boolean
    /** The hidden column with the condition of the tone. */
    tone?: ColumnPlan
    /** On the column of a tone: the column that has it. */
    toneOf?: ColumnPlan
}

export const formulaAt = (plan: ColumnPlan) => `${plan.at}.${plan.toneOf ? 'when' : 'formula'}`

export interface GroupPlan {
    group: SpecGroup
    column: ColumnPlan
    at: string
}

export interface PivotPlan {
    pivot: NonNullable<ReportSpec['pivot']>
    path: BoundPath
    cell: ColumnPlan
    most: number
}

export interface SortPlan {
    column?: ColumnPlan
    formula?: SpecNode
    at: string
    isDescending: boolean
}

/** One level of child rows: every hop from the first source to its link, and its columns. */
export interface NestLevel {
    hops: Hop[]
    columns: ColumnPlan[]
}

export interface OptionsPlan {
    def: ParamDef
    from: OptionsFrom
    at: string
    source: SourceDefinition
    value: BoundPath
    /** Absent with a `labelFormula`. */
    label?: BoundPath
    group?: BoundPath
    order?: BoundPath
    groupOrder: { by: 'label' | 'declared' } | { by: 'path'; path: BoundPath }
}

/** A column that shows its share of a layout section: the column that it divides, and the section. */
export interface SectionPercentPlan {
    column: ColumnPlan
    of: ColumnPlan
    section: string
    scale: number
}

/** One value that a drill gives to a param of the report that it opens. */
export interface DrillPart {
    param: ParamDef
    form: 'param' | 'value' | 'from' | 'to' | 'group'
    /** The param of this report that is copied. */
    copies?: string
    formula?: SpecNode
    at: string
}

export interface DrillPlan {
    column: ColumnPlan
    drill: SpecDrill
    /** The parts for each group level, from 1. */
    levels: Map<number, DrillPart[]>
    pivotCells: DrillPart[]
}

export interface Plan {
    spec: ReportSpec
    sources: SourceMap
    base: SourceDefinition
    /** The columns in their order, then the hidden columns of the tones. */
    columns: ColumnPlan[]
    byId: Map<string, ColumnPlan>
    groups: GroupPlan[]
    pivot?: PivotPlan
    sort: SortPlan[]
    nest: NestLevel[]
    options: Map<string, OptionsPlan>
    /** The columns whose formula reads other cells of its row only, so a computed row can compute them. */
    derived: Set<string>
    /** By the id of the column. */
    percents: Map<string, SectionPercentPlan>
    drills: DrillPlan[]
    /** The sources that the report reads. */
    usedSources: Set<SourceDefinition>
    /** The decoded formula in the `value` of each lookup. */
    lookups: Map<SpecNode, SpecNode>
    /** The types of the cells: on a detail row, and on the group rows. */
    detailTypes: Map<string, ResultType>
    levelTypes: Map<string, ResultType>
}

export const isGroupColumn = ({ groups }: Plan, column: ColumnPlan) =>
    groups.some(group => group.column === column)

/** '' is a formula with no type of its own, such as null. */
export type ResultType = FieldType | ''

/** The formula of a write-in column: a number that is null on each row. */
export const WRITE_IN: SpecNode = Object.freeze({ value: null })
