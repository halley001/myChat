import { expect, test as base, type Browser, type Page } from "@playwright/test";

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const project = process.env.GCLOUD_PROJECT ?? "demo-mychat";
const PHONE = { width: 390, height: 780 };

/** Opens separate browsers, and fails the test on page errors or CSP violations. */
const test = base.extend<{ visitor: (viewport?: { width: number; height: number }) => Promise<Page> }>({
  visitor: async ({ browser }: { browser: Browser }, use) => {
    const problems: string[] = [];
    const pages: Page[] = [];
    await use(async (viewport = { width: 1100, height: 700 }) => {
      const page = await (await browser.newContext({ viewport })).newPage();
      page.on("pageerror", (error) => problems.push(String(error)));
      page.on("console", (message) => {
        if (/Content Security Policy|Hydration|hydrat/i.test(message.text())) problems.push(message.text());
      });
      page.on("dialog", (dialog) => dialog.accept());
      await page.goto("/");
      pages.push(page);
      return page;
    });
    await Promise.all(pages.map((page) => page.context().close()));
    expect(problems).toEqual([]);
  },
});

let run = 0;
/** Tests share the emulators, so give every person a new address. */
const address = (name: string) => `${name.toLowerCase()}.${Date.now()}.${run++}@example.com`;

async function register(page: Page, name: string, email: string) {
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
}

async function openEmailedLink(email: string) {
  let link: string | undefined;
  await expect(async () => {
    const response = await fetch(`http://${authHost}/emulator/v1/projects/${project}/oobCodes`);
    const { oobCodes } = (await response.json()) as { oobCodes: { email: string; oobLink: string }[] };
    link = oobCodes.find((code) => code.email === email)?.oobLink;
    expect(link).toBeTruthy();
  }).toPass();
  expect((await fetch(link!)).ok).toBe(true);
}

async function signUp(page: Page, name: string) {
  const email = address(name);
  await register(page, name, email);
  await openEmailedLink(email);
  await page.getByRole("button", { name: "I've verified my email" }).click();
  await expect(page.getByLabel("Email of the person to chat with")).toBeVisible();
  return email;
}

async function startChat(page: Page, email: string) {
  await page.getByLabel("Email of the person to chat with").fill(email);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
}

async function say(page: Page, text: string) {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByLabel("Message", { exact: true }).press("Enter");
}

const bubble = (page: Page, text: string) => page.locator(".bubble", { hasText: text });

test("two people sign up and chat, on desktop and phone", async ({ visitor }) => {
  const ann = await visitor();
  const ben = await visitor(PHONE);
  const [, benEmail] = await Promise.all([signUp(ann, "Ann"), signUp(ben, "Ben")]);

  await startChat(ann, "nobody@example.com");
  await expect(ann.getByText("No verified account uses that email address.")).toBeVisible();
  await startChat(ann, benEmail);
  await say(ann, "Hi Ben!");
  await say(ann, "<img src=x onerror=alert(1)>");
  await expect(bubble(ann, "onerror")).toContainText("20"); // Delivered: it has a date.
  await expect(ann.getByText("Seen", { exact: true })).toBeHidden();

  await expect(ben.getByLabel("2 unread")).toBeVisible();
  await expect(ben).toHaveTitle("(2) myChat");
  await ben.locator(".conversation").click();
  await expect(ben.locator(".bubble")).toHaveCount(2);
  await expect(ben.locator(".bubble img")).toHaveCount(0);
  await expect(ben).toHaveTitle("myChat");
  await expect(ann.getByText("Seen", { exact: true })).toBeVisible();

  await ben.getByLabel("Message", { exact: true }).fill("Hello Ann");
  await ben.getByRole("button", { name: "Send" }).click();
  await expect(bubble(ann, "Hello Ann")).toBeVisible();

  await ben.getByRole("button", { name: "Block" }).click();
  await expect(ann.getByText("Messages can't be sent in this conversation.")).toBeVisible();
  await expect(ann.getByRole("button", { name: "Send" })).toBeHidden();
  await ben.getByRole("button", { name: "Unblock" }).click();
  await expect(ann.getByRole("button", { name: "Send" })).toBeVisible();

  await ben.getByRole("button", { name: "Back to conversations" }).click();
  await expect(ben.locator(".conversation")).toBeVisible();
});

test("a failed message can be retried without duplicates", async ({ visitor }) => {
  const [ann, ben] = [await visitor(), await visitor()];
  const [, benEmail] = await Promise.all([signUp(ann, "Ann"), signUp(ben, "Ben")]);
  await startChat(ann, benEmail);
  await ann.route("**/messages", (route) => route.abort());
  await say(ann, "flaky");
  await expect(ann.getByRole("button", { name: /Not sent.*Try again/ })).toBeVisible();
  await ann.unroute("**/messages");
  await ann.getByRole("button", { name: /Try again/ }).click();
  await expect(ann.locator(".pending")).toHaveCount(0);
  await expect(bubble(ann, "flaky")).toHaveCount(1);
  await expect(ben.locator(".preview", { hasText: "flaky" })).toBeVisible();
});

test("long chats keep their order, load older messages and don't jump", async ({ visitor }) => {
  const [ann, ben] = [await visitor(), await visitor()];
  const [annEmail, benEmail] = await Promise.all([signUp(ann, "Ann"), signUp(ben, "Ben")]);
  await startChat(ann, benEmail);
  const fromAnn = Array.from({ length: 28 }, (_, i) => `a${i}.`);
  const fromBen = Array.from({ length: 26 }, (_, i) => `b${i}.`);
  for (const text of fromAnn) await say(ann, text);
  await expect(ben.locator(".preview", { hasText: "a27." })).toBeVisible();
  await startChat(ben, annEmail);
  for (const text of fromBen) await say(ben, text);
  await expect(bubble(ann, "b25.")).toBeInViewport();
  await expect(ann.locator(".bubble")).toHaveCount(50);

  const older = ann.getByRole("button", { name: "Load older messages" });
  await older.scrollIntoViewIfNeeded();
  await older.click();
  await expect(ann.locator(".bubble")).toHaveCount(54);
  const shown = await ann.locator(".bubble").evaluateAll((all) => all.map((b) => b.firstChild?.textContent));
  expect(shown).toEqual([...fromAnn, ...fromBen]);

  // Someone reading history isn't moved when a message arrives.
  await expect(bubble(ann, "a5.")).toBeInViewport();
  const before = await bubble(ann, "a5.").boundingBox();
  await say(ben, "new one");
  await expect(bubble(ann, "new one")).toHaveCount(1);
  expect((await bubble(ann, "a5.").boundingBox())!.y).toBeCloseTo(before!.y, 0);
});

test("reloading right after verifying still loads chats", async ({ visitor }) => {
  const [ann, ben] = [await visitor(), await visitor()];
  const benEmail = await signUp(ben, "Ben");
  const annEmail = address("Ann");
  await register(ann, "Ann", annEmail);
  await openEmailedLink(annEmail);
  await ann.reload();
  await startChat(ann, benEmail);
  await say(ann, "made it");
  await expect(ben.locator(".preview", { hasText: "made it" })).toBeVisible();
  await expect(ann.getByText("couldn't be loaded")).toBeHidden();
});

test("an unused chat is hidden from the other person until they start it too", async ({ visitor }) => {
  const [ann, ben] = [await visitor(), await visitor()];
  const [annEmail, benEmail] = await Promise.all([signUp(ann, "Ann"), signUp(ben, "Ben")]);
  await startChat(ann, benEmail);
  await expect(ann.getByRole("button", { name: "Block" })).toBeVisible();
  await expect(ben.locator(".conversation")).toHaveCount(0);
  await startChat(ben, annEmail);
  await expect(ben.getByRole("button", { name: "Block" })).toBeVisible();
});

test("drafts survive switching chats", async ({ visitor }) => {
  const [ann, ben, cat] = [await visitor(), await visitor(), await visitor()];
  const [, benEmail, catEmail] = await Promise.all([signUp(ann, "Ann"), signUp(ben, "Ben"), signUp(cat, "Cat")]);
  await startChat(ann, benEmail);
  await ann.getByLabel("Message", { exact: true }).fill("for Ben");
  await startChat(ann, catEmail);
  await expect(ann.locator(".open-thread").getByText("Cat", { exact: true })).toBeVisible();
  await expect(ann.getByLabel("Message", { exact: true })).toHaveValue("");
  await ann.locator(".conversation", { hasText: "Ben" }).click();
  await expect(ann.getByLabel("Message", { exact: true })).toHaveValue("for Ben");
});

test("sessions persist, and sign-out, sign-in and reset work", async ({ visitor }) => {
  const page = await visitor();
  const email = await signUp(page, "Ann");
  await page.reload();
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("That email and password don't match.")).toBeVisible();

  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("a reset link is on its way")).toBeVisible();

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Email of the person to chat with")).toBeVisible();
});

test("pages carry security headers", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-powered-by"]).toBeUndefined();
  expect((await request.post("/api/conversations", { data: {} })).status()).toBe(401);
});
