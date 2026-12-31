import { z } from "zod";
import type { AuthorCall } from "./author-api.js";
export const permission = z.enum([
  "read",
  "draft",
  "media",
  "publish",
  "trial",
  "send",
  "sales",
  "payments",
  "support",
  "rights",
  "analytics",
  "settings",
  "checks",
]);
export type Permission = z.infer<typeof permission>;

// No implication between rights. In particular a grant to write never grants delivery.
function unclassified(value: never): never {
  void value;
  throw new Error("Unclassified author operation");
}
export function requiredPermissions(call: AuthorCall): Permission[] {
  switch (call.tool) {
    case "author_context":
      return [];
    case "attachments":
      return ["read"];
    case "material_draft": {
      const cmd = call.command;
      switch (cmd.action) {
        case "library":
        case "search":
        case "read":
        case "video_annotations":
          return ["read"];
        case "video_start":
        case "video_status":
        case "video_replace":
        case "video_resolve":
        case "video_detach":
        case "video_annotations_save":
        case "video_delete":
        case "video_preview":
          return ["media"];
        case "rename":
        case "create":
        case "removeResource":
        case "append":
        case "edit":
        case "move":
        case "upload":
          return ["draft"];
        default:
          return unclassified(cmd);
      }
    }
    case "programme": {
      const cmd = call.command;
      switch (cmd.action) {
        case "published":
        case "list":
        case "read":
          return ["read"];
        case "live": {
          const live = cmd.command;
          switch (live.action) {
            case "list":
              return ["read"];
            case "schedule":
            case "reschedule":
              return ["publish"];
            case "record":
              return ["publish", "rights"];
            case "start":
            case "announce":
              return live.notify ? ["publish", "send"] : ["publish"];
            default:
              return unclassified(live);
          }
        }
        case "create":
        case "save":
        case "rename":
        case "cover":
          return ["draft"];
        case "addLesson":
          return cmd.publish ? ["draft", "publish"] : ["draft"];
        case "syncVideoPrivacy":
          return ["media"];
        case "reviewAnnouncement":
          return ["send"];
        case "announce":
          return cmd.notify
            ? cmd.publish
              ? ["publish", "send"]
              : ["send"]
            : ["publish"];
        case "pinAnnouncement":
        case "publishProgramme":
          return ["publish"];
        case "publishLessons":
          return cmd.notifyReaders ? ["publish", "send"] : ["publish"];
        default:
          return unclassified(cmd);
      }
    }
    case "funnel": {
      const cmd = call.command;
      switch (cmd.action) {
        case "list":
        case "preview":
        case "messages":
        case "message":
        case "history":
        case "status":
          return ["read"];
        case "save":
        case "compose":
        case "uploadMedia":
          return ["draft"];
        case "test":
        case "trial":
          return ["trial"];
        case "review":
        case "confirm":
        case "cancelMessage":
          return ["send"];
        case "entry":
        case "stop":
        case "publish":
          return ["publish", "send"];
        default:
          return unclassified(cmd);
      }
    }
    case "club": {
      const cmd = call.command;
      switch (cmd.action) {
        case "components":
        case "bundles":
        case "previewBundle":
        case "resources":
        case "contents":
        case "list":
          return ["read"];
        case "create":
        case "save":
          return ["draft"];
        case "uploadBundle":
        case "saveResource":
          return ["draft"];
        case "publishBundle":
        case "hideBundle":
        case "publishResource":
        case "hideResource":
        case "categorize":
        case "publish":
          return ["publish"];
        case "include":
        case "archive":
          return ["rights"];
        default:
          return unclassified(cmd);
      }
    }
    case "support": {
      const cmd = call.command;
      switch (cmd.action) {
        case "list":
        case "students":
        case "student":
        case "read":
        case "previewGrant":
          return ["support"];
        case "revoke":
        case "grant":
        case "applyGrant":
        case "recover":
          return ["support", "rights"];
        case "remind":
          return ["support", "send"];
        case "preferences":
          return ["settings"];
        case "refuseCharges":
        case "verifyProdamus":
        case "refund":
          return ["support", "payments"];
        default:
          return unclassified(cmd);
      }
    }
    case "sales": {
      const cmd = call.command;
      switch (cmd.action) {
        case "setClubTerms":
          return ["sales", "publish"];
        case "clubTerms":
        case "clubSales":
        case "enrollment":
        case "offers":
        case "courseSales":
          return ["read"];
        case "setClubSales":
        case "setEnrollment":
        case "publishOffer":
        case "setTerms":
        case "setMemberSales":
        case "setCourseSales":
        // The list names the buyers and holds the notes of the author.
        case "personalLinks":
        case "createPersonalLink":
        case "disablePersonalLink":
          return ["sales"];
        case "tariff":
          return cmd.tariff.notify ? ["sales", "send"] : ["sales"];
        case "payments":
          return ["payments"];
        default:
          return unclassified(cmd);
      }
    }
    case "enrollment": {
      const cmd = call.command;
      switch (cmd.action) {
        case "state":
        case "link":
          return ["read"];
        case "statistics":
        case "people":
          return ["analytics"];
        // A window whose messages are confirmed also asks for "send": it moves them.
        case "open":
        case "close":
        case "schedule":
        case "change":
        case "cancel":
        case "disableWindows":
        case "setTimeZone":
        case "setInvitation":
          return ["sales"];
        case "saveMessages":
          return ["draft"];
        case "testMessages":
          return ["trial"];
        case "reviewMessages":
        case "confirmMessages":
        case "cancelMessages":
          return ["send"];
        default:
          return unclassified(cmd);
      }
    }
    case "analytics":
      return ["analytics"];
    case "settings": {
      switch (call.command.action) {
        case "connection":
        case "disconnect":
          return [];
        case "announcements":
          return ["read"];
        case "reminder":
        case "history":
          return ["settings"];
        default:
          return unclassified(call.command);
      }
    }
    case "checks":
      return ["checks"];
    default:
      return unclassified(call);
  }
}
