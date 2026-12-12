'use client';
import {
    Logout as IconLogout,
    MenuBook as MenuBookIcon,
    Menu as MenuIcon,
    Person,
} from '@mui/icons-material';
import {
    AppBar,
    Avatar,
    Box,
    Button,
    Divider,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Toolbar,
    Tooltip,
    Typography,
} from '@mui/material';
import Image from 'next/image';
import NextLink from 'next/link';
import { useContext, useEffect, useRef, useState } from 'react';
import { UserContext } from '../../context/UserContext';
import logo from '../../images/playbingologo.png';
import { userAvatarUrl } from '../../lib/Utils';
import LinkButton from '../LinkButton';

export const pages = [
    { name: 'Games', path: '/games' },
    { name: 'Play', path: '/rooms' },
    { name: 'Discord', path: 'https://discord.gg/8sKNBaq8gu' },
];

interface Props {
    toggleNavDrawer: () => void;
}

export default function Header({ toggleNavDrawer }: Props) {
    const { user, logout } = useContext(UserContext);

    const [anchorElUser, setAnchorElUser] = useState<null | HTMLElement>(null);

    // Publish the header's rendered height as a CSS variable so layouts can
    // size things to the visible area below it (e.g. the room board on phones)
    const headerRef = useRef<HTMLElement>(null);
    useEffect(() => {
        const header = headerRef.current;
        if (!header) return;
        const root = document.documentElement;
        const observer = new ResizeObserver(() => {
            root.style.setProperty(
                '--header-height',
                `${header.getBoundingClientRect().height}px`,
            );
        });
        observer.observe(header);
        return () => {
            observer.disconnect();
            root.style.removeProperty('--header-height');
        };
    }, []);

    const handleOpenUserMenu = (event: React.MouseEvent<HTMLElement>) => {
        setAnchorElUser(event.currentTarget);
    };

    const handleCloseUserMenu = () => {
        setAnchorElUser(null);
    };

    const handleLogout = () => {
        logout();
        handleCloseUserMenu();
    };

    return (
        <>
            <AppBar position="sticky" id="global-header" ref={headerRef}>
                <Toolbar>
                    <IconButton
                        color="inherit"
                        aria-label="open drawer"
                        onClick={toggleNavDrawer}
                        edge="start"
                        sx={{ mr: { xs: 0.5, sm: 2 } }}
                    >
                        <MenuIcon />
                    </IconButton>
                    <LinkButton
                        href="/"
                        sx={{
                            px: { xs: 0.5, sm: 1 },
                            minWidth: 0,
                            // smaller logo on phones so the header doesn't eat
                            // into the board area
                            '& img': {
                                height: { xs: 36, sm: 52 },
                                width: 'auto',
                                // phones in landscape are wide but very short
                                '@media (max-height: 500px)': {
                                    height: 36,
                                },
                            },
                        }}
                    >
                        <Image src={logo} alt="PlayBingo logo" height={52} />
                    </LinkButton>
                    <Box sx={{ flexGrow: 1 }} id="collapsed-header-slot" />
                    {user ? (
                        <Box sx={{ flexGrow: 0 }}>
                            <Tooltip title="Open user menu">
                                <Button
                                    style={{ color: 'white' }}
                                    onClick={handleOpenUserMenu}
                                    sx={{
                                        display: 'flex',
                                        columnGap: 1,
                                    }}
                                >
                                    <Box
                                        component="span"
                                        sx={{
                                            display: {
                                                xs: 'none',
                                                sm: 'inline',
                                            },
                                        }}
                                    >
                                        {user.username}
                                    </Box>
                                    <Avatar
                                        src={
                                            user.avatar
                                                ? userAvatarUrl(user.avatar)
                                                : undefined
                                        }
                                        alt={user.username}
                                    />
                                </Button>
                            </Tooltip>
                            <Menu
                                id="menu-appbar"
                                anchorEl={anchorElUser}
                                anchorOrigin={{
                                    vertical: 'bottom',
                                    horizontal: 'right',
                                }}
                                keepMounted
                                transformOrigin={{
                                    vertical: 'top',
                                    horizontal: 'right',
                                }}
                                open={Boolean(anchorElUser)}
                                onClose={handleCloseUserMenu}
                            >
                                <MenuItem component={NextLink} href="/profile">
                                    <ListItemIcon>
                                        <Person />
                                    </ListItemIcon>
                                    <ListItemText>Profile</ListItemText>
                                </MenuItem>
                                {user.staff && (
                                    <MenuItem
                                        component={NextLink}
                                        href="/staff"
                                    >
                                        <ListItemIcon>
                                            <Person />
                                        </ListItemIcon>
                                        <ListItemText>
                                            Staff Dashboard
                                        </ListItemText>
                                    </MenuItem>
                                )}
                                <Divider />
                                <MenuItem component={NextLink} href="/docs">
                                    <ListItemIcon>
                                        <MenuBookIcon />
                                    </ListItemIcon>
                                    <ListItemText>Documentation</ListItemText>
                                </MenuItem>
                                <Divider />
                                <MenuItem onClick={handleLogout}>
                                    <ListItemIcon>
                                        <IconLogout fontSize="small" />
                                    </ListItemIcon>
                                    <Typography
                                        sx={{
                                            textAlign: 'center',
                                        }}
                                    >
                                        Logout
                                    </Typography>
                                </MenuItem>
                            </Menu>
                        </Box>
                    ) : (
                        <LinkButton href="/login">Login</LinkButton>
                    )}
                </Toolbar>
            </AppBar>
        </>
    );
}
