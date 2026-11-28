export function playbackAvailable(
  recording: { project: string; encrypted: boolean },
  open: boolean,
) {
  if (recording.project !== process.env.KINESCOPE_PROJECT_ID) return false;
  if (!recording.encrypted) return open;
  return (
    process.env.KINESCOPE_STRICT_PROJECT === recording.project &&
    !!process.env.KINESCOPE_CALLBACK_CREDENTIALS &&
    !!process.env.KINESCOPE_PLAYBACK_SECRET
  );
}
