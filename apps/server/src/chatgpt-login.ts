/**
 * Signs in with ChatGPT so VERIFIER=openai is charged to your ChatGPT plan, then lists the models it can use.
 *
 *   npm run login:chatgpt              sign in (opens the browser) and list models
 *   npm run login:chatgpt -- --models  only list the models of the saved session
 */
import { hasChatgptLogin, listChatgptModels, loginWithChatgpt } from "./verify/chatgpt-auth.ts";

if (!process.argv.includes("--models") || !hasChatgptLogin()) await loginWithChatgpt();
const models = await listChatgptModels();
console.log(`Modelos disponibles con tu plan (${models.length}):`);
for (const m of models) console.log(`  ${m}`);
console.log("Elige uno con OPENAI_VERIFIER_MODEL en apps/server/.env y pon VERIFIER=openai.");
