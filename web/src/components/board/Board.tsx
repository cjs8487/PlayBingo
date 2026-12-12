import { Box, useMediaQuery, useTheme } from '@mui/material';
import { useContext } from 'react';
import { AutoSizer } from 'react-virtualized-auto-sizer';
import { RoomContext } from '../../context/RoomContext';
import Cell from './Cell';

export default function Board() {
    const { board, revealCard } = useContext(RoomContext);

    const theme = useTheme();
    const isXSmall = useMediaQuery(theme.breakpoints.only('xs'));
    // the large padding only exists to make room for the hover zoom on cells,
    // which touch screens don't get
    const isTouch = useMediaQuery('(hover: none)');

    const rows = board.height;
    const cols = board.width;
    // tighter spacing on phones, where every pixel goes to the cells
    const gapPx = isXSmall ? 4 : 8;

    return (
        <Box
            sx={{
                flexGrow: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                width: '100%',
                height: '100%',
                position: 'absolute',
            }}
        >
            <Box
                sx={{
                    flex: '1 1 auto',
                    height: '100%',
                    textAlign: 'center',
                    p: isXSmall || isTouch ? 0.5 : 3,
                }}
            >
                <AutoSizer
                    renderProp={({ width, height }) => {
                        if (!width || !height) {
                            return null;
                        }
                        // Largest square cell size that lets the entire board
                        // fit in both dimensions, accounting for the gaps
                        // between cells. The whole board is always visible at
                        // no zoom; users can pinch-zoom if cells are too small.
                        const cellSize = Math.max(
                            0,
                            Math.min(
                                (width - (cols - 1) * gapPx) / cols,
                                (height - (rows - 1) * gapPx) / rows,
                            ),
                        );
                        const boardWidth = cellSize * cols + (cols - 1) * gapPx;
                        const boardHeight =
                            cellSize * rows + (rows - 1) * gapPx;
                        let leftMargin = 0;
                        let topMargin = 0;

                        if (boardWidth < width) {
                            leftMargin = (width - boardWidth) / 2;
                        }

                        if (boardHeight < height) {
                            topMargin = (height - boardHeight) / 2;
                        }

                        if (board.hidden) {
                            return (
                                <Box
                                    sx={{
                                        width: boardWidth,
                                        height: boardHeight,
                                        ml: `${leftMargin}px`,
                                        mt: `${topMargin}px`,
                                        border: 1,
                                        borderColor: 'divider',
                                        display: 'flex',
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        cursor: 'pointer',
                                        ':hover': {
                                            background: (theme) =>
                                                theme.palette.action.hover,
                                        },
                                    }}
                                    onClick={revealCard}
                                >
                                    Click to reveal card
                                </Box>
                            );
                        }

                        return (
                            <Box
                                sx={{
                                    width: boardWidth,
                                    height: boardHeight,
                                    display: 'grid',
                                    gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
                                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    textAlign: 'center',
                                    ml: `${leftMargin}px`,
                                    mt: `${topMargin}px`,
                                    gap: `${gapPx}px`,
                                }}
                            >
                                {board.board.map((row, rowIndex) =>
                                    row.map((cell, colIndex) => (
                                        <Cell
                                            key={
                                                cell.revealed
                                                    ? cell.goal.id
                                                    : 'hidden-' +
                                                      rowIndex +
                                                      '-' +
                                                      colIndex
                                            }
                                            row={rowIndex}
                                            col={colIndex}
                                            goal={
                                                cell.revealed
                                                    ? cell.goal
                                                    : undefined
                                            }
                                            completedTeams={cell.completedTeams}
                                            revealed={cell.revealed}
                                        />
                                    )),
                                )}
                            </Box>
                        );
                    }}
                />
            </Box>
        </Box>
    );
}
