import Star from '@mui/icons-material/Star';
import StarBorder from '@mui/icons-material/StarBorder';
import {
    Box,
    Card,
    CardActionArea,
    CardContent,
    CardMedia,
    IconButton,
    Typography,
} from '@mui/material';
import Link from 'next/link';
import React, { useState } from 'react';
import { useTimeoutFn } from 'react-use';
import CardHiddenActions from '../../../components/CardHiddenActions';
import { Game } from '@playbingo/types';
import { gameCoverUrl } from '../../../lib/Utils';

interface IGameCardProps {
    game: Game;
    index: number;
    isFavorite: boolean;
    onToggleFavorite: () => void;
}
export default function GameCard({
    game: { slug, coverImage, name },
    index,
    isFavorite,
    onToggleFavorite,
}: IGameCardProps): React.ReactNode {
    const [hasRendered, setHasRendered] = useState(false);

    useTimeoutFn(
        () => {
            setHasRendered(true);
        },
        1500 + 1000 + 100 * index,
    );

    return (
        <Card
            key={slug}
            sx={{
                position: 'relative',
                height: '100%',
                ...(hasRendered
                    ? {}
                    : {
                          animation: '1.5s 1 slidein',
                          animationDelay: `${1 + index * 0.1}s`,
                          animationFillMode: 'backwards',
                      }),
            }}
        >
            <CardHiddenActions align="right">
                <IconButton
                    aria-label={`Favorite ${name}`}
                    aria-pressed={isFavorite}
                    onClick={onToggleFavorite}
                >
                    {isFavorite ? <Star /> : <StarBorder />}
                </IconButton>
            </CardHiddenActions>
            <CardActionArea
                href={`/games/${slug}`}
                LinkComponent={Link}
                sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    flexGrow: 1,
                    height: '100%',
                }}
            >
                {coverImage && (
                    <CardMedia
                        component="img"
                        image={gameCoverUrl(coverImage)}
                        sx={{
                            width: '100%',
                            aspectRatio: '11 / 16',
                            objectFit: 'cover',
                        }}
                    />
                )}
                {!coverImage && (
                    <Box
                        sx={{
                            width: '100%',
                            aspectRatio: '11 / 16',
                            position: 'relative',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: '1px',
                            boxShadow: 'inset 0 0 12px',
                        }}
                    >
                        <Typography
                            sx={{
                                position: 'absolute',
                                bottom: 0,
                                left: 0,
                                right: 0,
                                top: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            {slug}
                        </Typography>
                    </Box>
                )}
                <CardContent sx={{ flexGrow: 1 }}>
                    <Typography variant="h6" sx={{ textAlign: 'center' }}>
                        {name}
                    </Typography>
                </CardContent>
            </CardActionArea>
        </Card>
    );
}
