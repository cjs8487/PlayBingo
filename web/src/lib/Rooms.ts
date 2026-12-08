interface CreateRoomOptions {
    name: string;
    nickname: string;
    password: string;
    game?: string;
    variant?: string;
    boardSize?: number;
    mode: string;
    lineCount: number;
}

export async function createRoom(options: CreateRoomOptions): Promise<string> {
    const response = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
    });
    if (!response.ok) {
        throw new Error(await response.text());
    }

    const { slug, authToken } = await response.json();
    localStorage.setItem('PlayBingo.temp.nickname', options.nickname);
    localStorage.setItem(`authToken-${slug}`, authToken);
    return slug;
}
