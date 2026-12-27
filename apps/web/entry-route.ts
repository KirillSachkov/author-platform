const id = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const learningRoute = new RegExp(
  `^/(?:courses(?:/(?:live|announcements)(?:/${id})?|/library|/${id}(?:/lessons/${id}|/navigation)?)?|club(?:/navigation|/collections/${id})?|lessons/${id})(?:\\?published=1)?(?:#(?:materials|courses|video-${id}))?$`,
  "i",
);

export function learningDestination(value: string | null) {
  return value &&
    (value === "/courses/library?filter=received" ||
      value === "/workshop" ||
      value === "/courses/resources" ||
      learningRoute.test(value) ||
      /^\/courses\/library(?:\?filter=received)?#file-[a-f0-9]{64}$/.test(
        value,
      ))
    ? value
    : undefined;
}

const commerceRoute = new RegExp(
  `^/(?:checkout|offers(?:/${id}(?:\\?source=[a-z0-9_-]{1,29})?)?|orders(?:/${id}(?:\\?return=payment)?)?)$`,
  "i",
);

export function commerceDestination(value: string | null) {
  return value && commerceRoute.test(value) ? value : undefined;
}
