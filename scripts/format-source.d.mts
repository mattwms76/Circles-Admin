export function repositoryFiles(root?: string): string[];
export function formatterArguments(
  mode: string,
  files: readonly string[]
): string[];
export function formatRepository(mode: string, root?: string): number;
