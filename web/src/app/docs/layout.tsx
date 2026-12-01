'use client';
import { Box } from '@mui/material';
import Footer from '../../components/footer/Footer';
import Header from './_components/Header';
import { Suspense } from 'react';
import { Loading } from 'mdi-material-ui';

export default function DocsLayout({ children }: LayoutProps<'/docs'>) {
    return (
        <Box
            sx={{
                display: 'flex',
                flexDirection: 'column',
                height: '100vh',
            }}
        >
            <Header />
            <Box
                sx={{
                    flexGrow: 1,
                }}
            >
                <Suspense fallback={<Loading />}>{children}</Suspense>
            </Box>
            <Footer />
        </Box>
    );
}
