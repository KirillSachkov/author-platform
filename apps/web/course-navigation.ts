import { escapeHtml } from "./html.js";

export function courseNavigation(course: string, lesson?: string) {
  const programme = "/courses/" + escapeHtml(course) + "?published=1";
  const destination = lesson
    ? "/courses/" + escapeHtml(course) + "/lessons/" + escapeHtml(lesson)
    : "/courses/library";
  return `<style>
    .course-dock{display:flex;gap:1rem;border-top:1px solid var(--line);background:var(--card);margin-top:1.5rem;padding:.5rem}
    .course-dock a{display:inline-flex;align-items:center;min-height:44px;color:var(--accent)}
    @media(max-width:42rem){html{scroll-padding-bottom:calc(5rem + env(safe-area-inset-bottom))}body{padding-bottom:calc(5rem + env(safe-area-inset-bottom))}.course-dock{position:fixed;z-index:2;inset:auto 0 0;margin:0;justify-content:space-evenly;padding-bottom:calc(.5rem + env(safe-area-inset-bottom))}}
    </style><nav class="course-dock" aria-label="Нижняя навигация курса"><a href="${programme}">Вся программа</a><a href="${destination}">${lesson ? "Урок" : "Моё обучение"}</a><a href="/offers">Предложения</a></nav>`;
}
