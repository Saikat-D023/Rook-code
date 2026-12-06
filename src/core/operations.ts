import * as fs from "fs/promises";
import * as path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

export interface Operations {
    readFile(targetPath: string): Promise<string>;
    writeFile(targetPath: string, content: string): Promise<string>;
    editFile(targetPath: string, find: string, replace: string): Promise<string>;
    executeBash(command: string): Promise<string>;
}

export class LocalOperations implements Operations {
    private workspaceDir: string;

    constructor(workspaceDir: string) {
        this.workspaceDir = path.resolve(workspaceDir);
    }

    private resolveAndValidatePath(targetPath: string): string {
        const resolvedPath = path.resolve(this.workspaceDir, targetPath);
        // path.relative, not startsWith: "/proj-evil" starts with "/proj" but is outside it.
        const rel = path.relative(this.workspaceDir, resolvedPath);
        if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
            throw new Error(`Access denied: Path ${targetPath} is outside the workspace directory.`);
        }
        return resolvedPath;
    }

    public async readFile(targetPath: string): Promise<string> {
        const safePath = this.resolveAndValidatePath(targetPath);
        return await fs.readFile(safePath, "utf-8");
    }

    public async writeFile(targetPath: string, content: string): Promise<string> {
        const safePath = this.resolveAndValidatePath(targetPath);
        await fs.mkdir(path.dirname(safePath), { recursive: true });
        await fs.writeFile(safePath, content, "utf-8");
        return `[Local] Wrote to ${targetPath}`;
    }

    public async editFile(targetPath: string, find: string, replace: string): Promise<string> {
        const safePath = this.resolveAndValidatePath(targetPath);
        const content = await fs.readFile(safePath, "utf-8");
        if (!content.includes(find)) throw new Error(`Text to replace was not found in ${targetPath}.`);
        // A replacer function, so `$&`, `$1` and `$$` in the new text stay literal.
        const newContent = content.replace(find, () => replace);
        await fs.writeFile(safePath, newContent, "utf-8");
        return `[Local] Edited ${targetPath}`;
    }

    public async executeBash(command: string): Promise<string> {
        try {
            const { stdout, stderr } = await execAsync(command, { cwd: this.workspaceDir });
            let output = "";
            if (stdout) output += `stdout:\n${stdout}\n`;
            if (stderr) output += `stderr:\n${stderr}\n`;
            return output || `[Local] Command executed successfully with no output.`;
        } catch (error) {
            const e = error as { stdout?: string; stderr?: string };
            let output = `[Local Error] Command failed:\n`;
            if (e.stdout) output += `stdout:\n${e.stdout}\n`;
            if (e.stderr) output += `stderr:\n${e.stderr}\n`;
            return output;
        }
    }
}
