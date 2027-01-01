import type { z } from "zod";
import type { announcement } from "../../packages/contracts/announcements.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import type { communityView } from "../../packages/contracts/community.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import type { FeaturedTool } from "../../packages/contracts/showcase.js";
import type { LiveItem } from "../../packages/contracts/live.js";
export interface HomeData {
  cabinet: Cabinet;
  allLatest?: boolean;
  host?: string | undefined;
  programme: LearnerProgramme | null;
  news: z.infer<typeof announcement>[] | null;
  lives: LiveItem[] | null;
  cards: KnowledgeCard[] | null;
  /** The main tools in the order of the author. Without them Home has no such block. */
  tools?: FeaturedTool[];
  community: z.infer<typeof communityView> | null;
  // The author opens the chat of the club without a subscription.
  authorClub?: HomeData["community"];
  authorChat?: string | null;
  seen: boolean;
  // Announcements already opened in this browser.
  openedNews: Set<string>;
  openedCourses?: Set<string>;
  payment?: string;
  /** The purchase in `payment` is of the club, so nothing of the club is offered beside it. */
  clubOrder?: boolean;
  /** There are paid orders to look at. */
  purchased?: boolean;
}

export function communityLink(
  chat: NonNullable<HomeData["community"]>["rows"][number],
) {
  const direct = chat.state === "member" && chat.url;
  return { route: direct || "/communities/" + chat.id, external: !!direct };
}
