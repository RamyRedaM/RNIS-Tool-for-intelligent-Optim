import type { Tech } from '../model/types';

export type ViewId =
  | 'home'
  | 'import'
  | 'inventory'
  | 'dump'
  | 'correlation'
  | 'kpi'
  | 'areas'
  | 'rules'
  | 'map'
  | 'site360'
  | 'export'
  | 'settings'
  | 'help';

export interface AppFilters {
  search: string;
  tech: Tech | 'ALL';
  kpiId: string;
  period: string;
}

export interface SelectionState {
  siteKey: string | null;
  cellKey: string | null;
  violationId: string | null;
  problemAreaId: string | null;
}
