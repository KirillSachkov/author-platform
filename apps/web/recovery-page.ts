import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { backBar, cabinetPage, pagePolicy } from "./cabinet-shell.js";

export const recoveryRoute = "/account/recovery";

export function serveRecovery(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? recoveryRoute, "http://localhost");
  const id = z.uuid().safeParse(url.searchParams.get("id"));
  const form = id.success
    ? `<form id="confirm-recovery" class="steps" method="post"><input name="id" type="hidden" value="${id.data}"><label class="field"><span class="flab">Код из письма</span><input class="inp codeinp" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="······" required></label><button class="btn btn-acc" type="submit">Подтвердить новый адрес</button></form><p class="psub" id="recovery-status" role="status" style="max-width: none"></p><a id="recovery-sign-in" class="btn btn-acc" href="/account" hidden>Войти с новой почтой</a><noscript><p class="fine">Для подтверждения включи JavaScript в браузере.</p></noscript>`
    : '<p class="psub" style="max-width: none">Открой ссылку из письма о восстановлении кабинета.</p>';
  res
    .writeHead(id.success ? 200 : 400, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": pagePolicy,
    })
    .end(
      cabinetPage({
        title: "Восстановление кабинета",
        cabinet: null,
        screen: "solo",
        bars: backBar("Вход", "/account"),
        body: `<div class="page cpage"><div class="authw"><span class="authmark" aria-hidden="true">s.</span><h1 class="h1">Восстановление кабинета</h1>${form}</div></div>`,
        scripts: id.success ? ["/support.js"] : [],
      }),
    );
}
