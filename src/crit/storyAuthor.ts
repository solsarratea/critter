import * as fs from "node:fs";
import * as nodePath from "node:path";
import { agentFileDir, agentFilePath, writeAgentFile } from "./agentFiles";
import { storyAuthorPrompt } from "./agentPrompt";
import { type CritFailure, runCrit } from "./cli";
import { errorMessage } from "./errors";

export type AuthorStoryOutcome =
  | { readonly kind: "ok"; readonly prompt: string; readonly storyPath: string }
  | CritFailure;

export async function prepareStory(critPath: string, cwd: string, replace: boolean): Promise<AuthorStoryOutcome> {
  try {
    const dir = agentFileDir(cwd, "story", ["guide.md", "prep.txt", "story.json"]);
    const guide = await runCrit({ critPath, cwd, args: ["story", "--guide"] });
    if (guide.kind !== "ok") return guide;
    writeAgentFile(dir, "guide.md", guide.stdout);
    const prepPath = agentFilePath("story", "prep.txt");
    const prep = await runCrit({ critPath, cwd, args: ["story", "--prep", prepPath] });
    if (prep.kind !== "ok") return prep;
    if (!fs.existsSync(nodePath.join(dir, "prep.txt"))) {
      return { kind: "failed", message: "crit story --prep wrote no prep file (no diff to review?)" };
    }
    const prompt = storyAuthorPrompt(
      {
        guidePath: agentFilePath("story", "guide.md"),
        prepPath,
        storyPath: agentFilePath("story", "story.json"),
      },
      replace,
    );
    return { kind: "ok", prompt, storyPath: nodePath.join(dir, "story.json") };
  } catch (error: unknown) {
    return { kind: "failed", message: errorMessage(error) };
  }
}
