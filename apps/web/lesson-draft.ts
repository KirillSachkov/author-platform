// Each open video editor owns the pending changes for its recording.
export const annotationSaves = new Set<() => Promise<void>>();
export async function saveAnnotationDrafts() {
  for (const save of annotationSaves) await save();
}
