import type { z } from "zod";
import type { announcement } from "../../packages/contracts/announcements.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import type { communityView } from "../../packages/contracts/community.js";
import type { ReaderGuide } from "../../packages/contracts/club-guides.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
export interface HomeData {
  cabinet: Cabinet;
  programme: LearnerProgramme | null;
  news: z.infer<typeof announcement>[] | null;
  lives: LiveItem[] | null;
  cards: KnowledgeCard[] | null;
  files:
    | {
        id?: string | undefined;
        title: string;
        source?: string | null | undefined;
      }[]
    | null;
  guides: ReaderGuide[];
  community: z.infer<typeof communityView> | null;
  authorClub?: HomeData["community"];
  seen: boolean;
  payment?: string;
}

export function communityLink(
  chat: NonNullable<HomeData["community"]>["rows"][number],
) {
  const direct = chat.state === "member" && chat.url;
  return { route: direct || "/communities/" + chat.id, external: !!direct };
}

export function mainChat(community: HomeData["community"]) {
  const chat =
    community?.rows.find((c) => c.kind === "group") ?? community?.rows[0];
  return chat && { title: chat.title, kind: chat.kind, ...communityLink(chat) };
}
