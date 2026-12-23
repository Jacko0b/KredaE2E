/** Najprostszy test całości: strona startowa pokazuje logowanie z nickiem i hasłem. */
import { expect, test } from "@playwright/test";

test("strona startowa prosi o nick i hasło", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Nick").fill("Ala");
  await expect(page.getByLabel("Hasło")).toHaveAttribute("type", "password");
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeEnabled();
});
