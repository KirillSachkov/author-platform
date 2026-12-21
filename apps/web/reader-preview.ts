// Display only. Preview must never depend on the local role-switching secret.
export const readerPreview = process.env.STAND_SERVER_PREVIEW === "1";
