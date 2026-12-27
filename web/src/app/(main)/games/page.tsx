'use client';
import { Game } from '@playbingo/types';
import {
    Box,
    Button,
    Typography,
    IconButton,
    TextField,
    InputAdornment,
    Grid,
    Accordion,
    AccordionSummary,
    AccordionDetails,
} from '@mui/material';
import { ExpandMore, Clear } from '@mui/icons-material';
import { inputBaseClasses } from '@mui/material/InputBase';
import Link from 'next/link';
import React, { useContext, useState } from 'react';
import { useLatest, useLocalStorage } from 'react-use';
import { mutate } from 'swr';
import { UserContext } from '../../../context/UserContext';
import { useApi } from '../../../lib/Hooks';
import { alertError } from '../../../lib/Utils';
import GameCard from '../rooms/GameCard';

const modKey = 'Moderated Games';
const favoritesKey = 'Favorites';
const allKey = 'All Games';

type gamesKeys = typeof modKey | typeof favoritesKey | typeof allKey;
type GamesKeys = gamesKeys[number];

export default function Games(): React.ReactNode {
    const { user, loggedIn } = useContext(UserContext);

    const [searchString, updateSearchString] = useState<string>('');

    const { data: gameList, isLoading, error } = useApi<Game[]>('/api/games');

    const [localFavorites, setLocalFavorites] = useLocalStorage<string[]>(
        'playbingo-favorites',
        [],
    );
    const latestFavorites = useLatest(localFavorites);

    const [collapsedSections, setCollapsedSections] = useLocalStorage<
        Record<GamesKeys, boolean>
    >('playbingo-gameslist-sections', {
        [allKey]: false,
        [favoritesKey]: false,
        [modKey]: false,
    });

    const handleAccordionChange = (key: GamesKeys) => () => {
        if (!collapsedSections) return;
        const newState = collapsedSections;
        newState[key] = !collapsedSections[key];
        setCollapsedSections(newState);
    };

    if (!gameList || isLoading) {
        return null;
    }

    if (error) {
        return 'Unable to load game list.';
    }

    const gamesBase: { [k in GamesKeys]: Game[] } = {
        [favoritesKey]: [],
        [modKey]: [],
        [allKey]: [],
    };

    const filteredList = searchString
        ? gameList.filter((game) =>
              searchString
                  ? game.name
                        .toLowerCase()
                        .includes(searchString.toLowerCase()) ||
                    game.slug.toLowerCase().includes(searchString.toLowerCase())
                  : true,
          )
        : gameList;
    const cachedFavorites = new Set(localFavorites);
    const isFavorite = (game: Game) =>
        game.favorited || cachedFavorites.has(game.slug);

    const toggleFavorite = async ({ slug, favorited }: Game) => {
        // A cached favorite may predate login. Removing it should not POST it.
        const isCached = cachedFavorites.has(slug);
        if (loggedIn && (favorited || !isCached)) {
            const response = await fetch(`/api/games/${slug}/favorite`, {
                method: favorited ? 'DELETE' : 'POST',
            }).catch(() => undefined);
            if (!response?.ok) {
                alertError('Unable to update favorites.');
                return;
            }
            mutate('/api/games');
        }

        if (isCached) {
            // Another favorite may have changed while the request was pending.
            setLocalFavorites(
                latestFavorites.current?.filter((s) => s !== slug),
            );
        } else if (!loggedIn) {
            setLocalFavorites([...(localFavorites ?? []), slug]);
        }
    };

    const games = filteredList.reduce<{ [k in GamesKeys]: Game[] }>(
        (curr: { [k in GamesKeys]: Game[] }, game) => {
            if (loggedIn && user && game.isMod) {
                curr[modKey].push(game);
            }
            if (isFavorite(game)) {
                curr[favoritesKey].push(game);
            }
            curr[allKey].push(game);

            return curr;
        },
        gamesBase,
    );

    Object.values(games).forEach((list: Game[]) =>
        list.sort(
            (a, b) =>
                Number(isFavorite(b)) - Number(isFavorite(a)) ||
                a.name.localeCompare(b.name),
        ),
    );

    return (
        <Box
            sx={{
                flexGrow: 1,
                px: 2,
            }}
        >
            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2,
                    py: 1,
                    borderBottom: 2,
                    borderColor: 'divider',
                    flexWrap: 'wrap',
                }}
            >
                <Typography>{gameList.length} games loaded</Typography>

                <Box
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        flexGrow: 1,
                        maxWidth: '50%',
                    }}
                >
                    <TextField
                        label="Search games"
                        variant="outlined"
                        size="small"
                        fullWidth
                        value={searchString}
                        onChange={(e) => updateSearchString(e.target.value)}
                        slotProps={{
                            input: {
                                endAdornment: (
                                    <InputAdornment
                                        position="end"
                                        sx={{
                                            alignSelf: 'flex-end',
                                            opacity: 0,
                                            [`[data-shrink=true] ~ .${inputBaseClasses.root} > &`]:
                                                {
                                                    opacity: 1,
                                                },
                                            alignItems: 'center',
                                        }}
                                    >
                                        <IconButton
                                            onClick={() =>
                                                updateSearchString('')
                                            }
                                            size="small"
                                            sx={{ ml: 1, whiteSpace: 'nowrap' }}
                                        >
                                            <Clear />
                                        </IconButton>
                                    </InputAdornment>
                                ),
                            },
                        }}
                    />
                </Box>

                {searchString && (
                    <Typography>Found {filteredList.length} games</Typography>
                )}

                <Box sx={{ flexGrow: 1 }} />

                {loggedIn && (
                    <Button href="/games/new" LinkComponent={Link}>
                        Create a new game
                    </Button>
                )}
            </Box>
            {Object.keys(games)
                .filter((k) => games[k as GamesKeys].length > 0)
                .map((k) => {
                    // need to specifically type key as GamesKeys here so ts can properly reduce the string
                    const key: GamesKeys = k as GamesKeys;
                    const filteredGames = games[key];

                    if (filteredGames.length === 0) return null;

                    // this is always defined because we initialize the value, alltho even if it wasn't we'd still get a falsy value
                    const isCollapsed = collapsedSections![key];
                    return (
                        <Accordion
                            expanded={!isCollapsed}
                            onChange={handleAccordionChange(key)}
                            sx={{
                                background: 'transparent',
                            }}
                            key={k}
                        >
                            <AccordionSummary expandIcon={<ExpandMore />}>
                                <Typography variant="h5" sx={{ lineHeight: 1 }}>
                                    {key}
                                </Typography>
                            </AccordionSummary>
                            <AccordionDetails>
                                <Box
                                    sx={{
                                        display: 'grid',
                                        gap: 2,
                                        gridTemplateColumns: {
                                            xs: 'repeat(1, 1fr)',
                                            sm: 'repeat(2, 1fr)',
                                            md: 'repeat(4, 1fr)',
                                            lg: 'repeat(5, 1fr)',
                                            xl: 'repeat(6, 1fr)',
                                        },
                                    }}
                                >
                                    {filteredGames.map((game, index) => (
                                        <Grid key={game.slug}>
                                            <GameCard
                                                key={game.slug}
                                                game={game}
                                                index={index}
                                                isFavorite={isFavorite(game)}
                                                onToggleFavorite={() =>
                                                    toggleFavorite(game)
                                                }
                                            />
                                        </Grid>
                                    ))}
                                </Box>
                            </AccordionDetails>
                        </Accordion>
                    );
                })}
        </Box>
    );
}
