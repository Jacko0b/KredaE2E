/** Schowek systemu w testach: wkłada do niego to, co skopiowałby inny program. */
import type { Page } from "@playwright/test";
import type { Kolor } from "./dwie-osoby";
import { kolorowyPng } from "./obrazy-pliki";

/** Obraz 200×100 w jednym kolorze, a obok niego tekst, jeśli go podano: tak kopiują na przykład edytory dokumentów. */
export async function obrazDoSchowka(page: Page, kolor: Kolor, tekst?: string) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(
    async ({ dane, tekst }) => {
      const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
      const obraz = { "image/png": new Blob([bajty], { type: "image/png" }) };
      await navigator.clipboard.write([new ClipboardItem(tekst ? { ...obraz, "text/plain": tekst } : obraz)]);
    },
    { dane: kolorowyPng(200, 100, kolor).toString("base64"), tekst },
  );
}
