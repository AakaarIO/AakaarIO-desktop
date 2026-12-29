// The words of the website's "New project" page (UI-Server/app/prompt-entry). The ids are what
// the API expects.

export type Mode = "frontend" | "backend" | "fullstack";

export const MODES: {
  id: Mode;
  label: string;
  desc: string;
  cta: string;
  example: string;
}[] = [
  {
    id: "frontend",
    label: "Website",
    desc: "The pages people see. You can edit every part visually afterwards.",
    cta: "Create my website",
    example:
      "e.g. A website for my bakery with a menu, photos of our cakes and a form to order a custom cake…",
  },
  {
    id: "backend",
    label: "App backend",
    desc: "The behind-the-scenes part: saving data, user accounts, orders.",
    cta: "Create my backend",
    example:
      "e.g. A backend for a small online shop: products, customer orders and a shopping cart…",
  },
  {
    id: "fullstack",
    label: "Complete app",
    desc: "A website and its backend, built together and already connected.",
    cta: "Create my app",
    example:
      "e.g. A booking app for my yoga studio: a class schedule people can sign up for, with accounts…",
  },
];

export const NICHES = [
  {
    id: "REST CRUD API",
    label: "Simple database",
    desc: "Save, edit and list any kind of item",
  },
  {
    id: "Auth System",
    label: "User accounts",
    desc: "Let people sign up and log in",
  },
  {
    id: "Task Manager API",
    label: "Tasks & teams",
    desc: "Projects, tasks and team members",
  },
  {
    id: "E-commerce Backend",
    label: "Online store",
    desc: "Products, orders and a shopping cart",
  },
  {
    id: "Blog / CMS API",
    label: "Blog or articles",
    desc: "Posts, tags and authors",
  },
];

/** The sentence under the title changes between these. */
export const LEDES = [
  "Describe your idea in everyday words. We’ll turn it into a real project you can change however you like — no coding needed.",
  "Tell us what you need — a shop, a portfolio, a booking page — and we’ll build the first version for you.",
  "No design skills and no code. Say what you want, then change any word, colour or section afterwards.",
  "A website, the backend behind it, or both — it all starts with a sentence.",
];

export const IDEAS = [
  {
    short: "Designer portfolio, three projects",
    text: "A portfolio for a freelance brand designer. Large name, one-line role, three equal project cards with the outcome of each project, a skills row, and a contact form. One column on a phone, three cards on a desktop.",
  },
  {
    short: "Bakery shop with prices",
    text: "An online shop for a neighbourhood bakery. Header with cart count, a short hero about sourdough, category chips, and eight products each showing name, price, and Add to bag. Same card size throughout.",
  },
  {
    short: "Support inbox, three prices",
    text: "A landing page for a support-team inbox. One headline, one sentence, a Start trial action, three feature cards, four customer names, and three pricing tiers with the middle one marked Most chosen.",
  },
  {
    short: "Food writer, featured essay",
    text: "A magazine homepage for a food writer. One featured essay, six article cards with category and reading time, a topic list beside them on desktop, and an email sign-up. No welcome-to-my-blog line.",
  },
];

/** Plain names of the parts a description asks for. */
const SECTIONS: [string, RegExp][] = [
  ["Top banner", /hero|banner/],
  ["Features", /feature|services grid|skills/],
  ["Pricing", /pricing|tier|packages/],
  ["Reviews", /testimonial|review/],
  ["Photo gallery", /gallery|masonry|portfolio|destinations|photo/],
  ["Product list", /product|shop|store/],
  ["Articles", /blog|article|post/],
  ["Team", /team|practitioner|chef|author bio|about me/],
  ["Charts & tables", /dashboard|chart|table|data/],
  [
    "Contact / booking form",
    /contact|form|booking|reservation|scheduling|appointment/,
  ],
  ["Newsletter sign-up", /newsletter|subscription|subscribe/],
  ["Menu", /\bmenu\b/],
  ["Call to action", /footer|call-to-action|\bcta\b/],
];

export function sectionsOf(text: string) {
  const lower = text.toLowerCase();
  return SECTIONS.filter(([, words]) => words.test(lower)).map(
    ([name]) => name,
  );
}

const DETAIL = [
  "Add a little more detail",
  "Good start",
  "Looking good",
  "Great — plenty to work with",
];

/** How much there is to work with: a step from 0 to 3, and the words for it. */
export function detailOf(text: string) {
  const length = text.trim().length;
  const sections = sectionsOf(text).length;
  let level = 3;
  if (length < 25) level = 0;
  else if (length < 70 || sections < 2) level = 1;
  else if (length < 150 || sections < 4) level = 2;
  return {
    level,
    words: length ? DETAIL[level]! : "The more detail, the better",
  };
}

export function timeAgo(then: number, now = Date.now()) {
  const minutes = Math.round(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}
