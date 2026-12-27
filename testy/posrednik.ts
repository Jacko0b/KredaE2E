/** Pośrednik WebSocketu między stroną a serwerem dla testów, które odcinają sieć, uciszają łącze albo gubią potwierdzenie. */
import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * Pośrednik WebSocketu tej strony. `zerwij` odcina sieć aż do `przywroc`, a `zerwijRozmowe` tylko WebSocket, więc zwykłe
 * żądania działają. Nowe połączenia czekają wtedy bez odpowiedzi. `zgubPotwierdzenie` zrywa połączenie w chwili, gdy serwer
 * potwierdza zmianę, więc przeglądarka nie dowiaduje się, że została zapisana. `zamilcz` niczego nie zamyka: otwarte
 * połączenia przestają przenosić wiadomości w obie strony, a nowe nie dostają odpowiedzi, aż do `przywroc`.
 */
export async function posrednik(page: Page) {
  const otwarte = new Set<{ strona: WebSocketRoute; serwer: WebSocketRoute; milczy?: boolean }>();
  const czekajace = new Set<WebSocketRoute>();
  const wyslaneListy: string[] = [];
  let zamknietePrzezStrone = 0;
  let odciete = false;
  let gubic = false;

  const rozlacz = () => {
    for (const { strona, serwer } of otwarte) {
      void serwer.close();
      void strona.close({ code: 1001 });
    }
    otwarte.clear();
  };

  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    if (odciete) return void czekajace.add(strona);
    const serwer = strona.connectToServer();
    const polaczenie: { strona: WebSocketRoute; serwer: WebSocketRoute; milczy?: boolean } = { strona, serwer };
    otwarte.add(polaczenie);
    strona.onClose(() => {
      if (!otwarte.delete(polaczenie)) return; // zerwał je pośrednik
      zamknietePrzezStrone++;
      void serwer.close();
    });
    strona.onMessage((dane) => {
      if (polaczenie.milczy) return;
      const wiadomosc = JSON.parse(dane.toString());
      if (wiadomosc.typ === "zmiana") wyslaneListy.push(wiadomosc.id);
      serwer.send(dane);
    });
    serwer.onMessage((dane) => {
      if (polaczenie.milczy) return;
      if (gubic && JSON.parse(dane.toString()).typ === "potwierdzenie") {
        gubic = false;
        rozlacz();
      } else {
        strona.send(dane);
      }
    });
  });

  const zerwijRozmowe = () => {
    odciete = true;
    rozlacz();
  };

  return {
    wyslaneListy,
    zamknietePrzezStrone: () => zamknietePrzezStrone,
    zerwijRozmowe,
    zamilcz() {
      odciete = true;
      for (const polaczenie of otwarte) polaczenie.milczy = true;
    },
    async zerwij() {
      await page.context().setOffline(true);
      zerwijRozmowe();
    },
    async przywroc() {
      odciete = false;
      await page.context().setOffline(false);
      for (const strona of czekajace) void strona.close({ code: 1001 });
      czekajace.clear();
    },
    zgubPotwierdzenie() {
      gubic = true;
    },
  };
}
