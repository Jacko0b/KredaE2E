/** Najprostszy test całości: strona startowa się otwiera i przyjmuje login. */
import { expect, test } from "@playwright/test";

test("strona startowa pozwala wpisać login", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("Wprowadź login").fill("Ala");
  await expect(page.getByRole("button", { name: "Potwierdź" })).toBeEnabled();
});
