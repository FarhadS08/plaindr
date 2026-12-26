import { type ComponentType, lazy, useState } from "react";
import { pageAfterReload } from "./reloadOnMissingPage";

/** The pages that come with the first download. See the routes in App.tsx. */
const INCLUDED = ["/", "/sign-in", "/sign-up"];

let LoadedPages: ComponentType | undefined;

async function loadAppPages() {
  const module = await import("@/pages/AppPages").then(pageAfterReload);
  LoadedPages = module.default;
  return module;
}

const LazyPages = lazy(loadAppPages);

/** The pages behind the sign-in, loaded when first opened. */
export function AppPages() {
  // `lazy` always shows the loading screen first, even when the file is
  // there, and React then keeps that screen up for about 300 ms. Chosen once:
  // a switch while the page is open would start it over.
  const [Pages] = useState(() => LoadedPages ?? LazyPages);
  return <Pages />;
}

const LONGEST_WAIT_MS = 500;

/**
 * Resolves once the file that `pathname` needs is there. On a slow connection
 * it stops waiting, so that the loading screen shows instead of nothing.
 */
export async function pageFileFor(
  pathname: string,
  load: () => Promise<unknown> = loadAppPages,
): Promise<void> {
  const address = pathname.replace(/(.)\/+$/, "$1");
  if (INCLUDED.includes(address)) return;
  await Promise.race([
    load(),
    new Promise(resolve => setTimeout(resolve, LONGEST_WAIT_MS)),
  ]);
}
