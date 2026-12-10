import { profileMenu } from "../../packages/contracts/verification-profiles.js";
import { row } from "./course-cards.js";
import { profilesEnabled } from "./profile-gateway.js";

// The author's own pages, listed in the cabinet.
export const authorLinks = () =>
  `<div class="rows">${row({ title: "Раздел автора", route: "/author" })}${profilesEnabled ? row({ title: "Проверочные профили", route: profileMenu }) : ""}</div>`;
