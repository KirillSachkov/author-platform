const id = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const asset = new RegExp(
  `^/api/v1/(?:courses/${id}/)?lessons/${id}/assets/${id}$`,
);
export const readerPath = (path: string) =>
  asset.test(path) ||
  /^\/(?:account|courses(?:\/[^/]+)*|lessons\/[^/]+|club(?:\/navigation|\/collections\/[^/]+)?)?$/.test(
    path,
  );
