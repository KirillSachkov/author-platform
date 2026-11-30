import { programmeRights } from "../../access/index.js";

// A null course identifies the club audience in announcements and sessions.
export async function audiences(account: string): Promise<(string | null)[]> {
  const { grants, club } = await programmeRights(account);
  return club?.expires ? [...grants, null] : [...grants];
}

export async function eligible(account: string, course: string | null) {
  return (await audiences(account)).includes(course);
}

// array_position also matches the null club audience.
export const visibleAudience =
  "($1::boolean OR array_position($2::uuid[], course_id) IS NOT NULL)";
