import { useSyncExternalStore } from "react";

const get = () => location.hash.replace(/^#/, "") || "/";
const subscribe = (cb: () => void) => {
  addEventListener("hashchange", cb);
  return () => removeEventListener("hashchange", cb);
};

export const useRoute = () => useSyncExternalStore(subscribe, get);
export const navigate = (path: string) => { location.hash = path; };

/**
 * The last page the person was on outside the package manager (a project, the dashboard…).
 * The package manager's back button returns there, however many package pages were visited in between.
 */
const inPackages = (route: string) => /^\/packages(\/|\?|$)/.test(route);
let lastOutside = "/";
const remember = () => { const r = get(); if (!inPackages(r)) lastOutside = r; };
remember();
addEventListener("hashchange", remember);

export const leavePackages = () => navigate(lastOutside);
