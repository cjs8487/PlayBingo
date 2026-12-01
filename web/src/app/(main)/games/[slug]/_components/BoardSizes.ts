import type { BoardSizeOptions } from '@playbingo/shared';

export async function getBoardSizes(
    slug: string,
    variant?: string,
): Promise<BoardSizeOptions> {
    const query = variant ? `?${new URLSearchParams({ variant })}` : '';
    const response = await fetch(
        `/api/games/${encodeURIComponent(slug)}/boardSizes${query}`,
    );
    if (!response.ok) throw new Error(await response.text());
    return response.json();
}

export function defaultBoardSize(options: BoardSizeOptions) {
    return options.sizes.includes(5) ? 5 : options.sizes[0];
}
