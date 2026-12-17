export type GrantHandle = {
  kind: "grant";
  account: string;
  basis: string;
  right: "club" | "course" | "material" | "community";
  target: string;
};
export type GrantWindow = {
  startsAt: string;
  expiresAt: string | null;
  cohort: boolean;
};
