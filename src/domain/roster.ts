/** Identity metadata is never an input to pace or race-order calculations. */
export type RosterContext =
  | { readonly kind: "fictional"; readonly label: string }
  | { readonly kind: "season"; readonly seriesId: string; readonly year: number };

export interface RosterReference {
  readonly id: string;
  readonly version: string;
  readonly context: RosterContext;
}

export interface DriverIdentity {
  readonly driverId: string;
  readonly teamId: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly raceNumber?: number;
}

export interface TeamIdentity {
  readonly teamId: string;
  readonly name: string;
  readonly color?: string;
  readonly assetPath?: string;
}

export interface SeasonRoster extends RosterReference {
  readonly snapshotDate?: string;
  readonly eventDate?: string;
  readonly eventName?: string;
  readonly sessionKey?: number;
  readonly drivers: readonly DriverIdentity[];
  readonly teams: readonly TeamIdentity[];
}
