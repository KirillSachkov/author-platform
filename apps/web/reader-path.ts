export const readerPath = (path: string) =>
  /^\/(?:account|courses(?:\/[^/]+)*|lessons\/[^/]+|club(?:\/navigation|\/collections\/[^/]+)?)?$/.test(
    path,
  );
