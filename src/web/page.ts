import { create } from "zustand";

/** The parts of AakaarIO that are in the app. The others open on the website. */
export type Page = "build" | "templates" | "gallery";

export const usePage = create<{ page: Page }>()(() => ({ page: "build" }));

export const goTo = (page: Page) => usePage.setState({ page });
