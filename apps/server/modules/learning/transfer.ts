export type ProgressHandle = {
  kind: "read" | "bookmark" | "position";
  account: string;
  target: string;
};
