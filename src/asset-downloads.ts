export const downloadLabels = {
  archive: "asset",
  recipe: "recipe",
  model: "GLB",
  descriptor: "descriptor",
  provenance: "provenance",
} as const;

export type DownloadRole = keyof typeof downloadLabels;
export const downloadRoles = Object.keys(downloadLabels) as DownloadRole[];
export type AssetOutput = { key: string } & Partial<Record<DownloadRole, string>>;
