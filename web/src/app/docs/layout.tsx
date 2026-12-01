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
                display: 'grid',
                gridTemplateColumns: '1fr',
                gridTemplateRows: 'auto 1fr auto',
                height: '100%',
                maxHeight: '100%',
                overflow: 'auto',
            }}
        >
            <Header />
            <Suspense fallback={<Loading />}>{children}</Suspense>
            <Footer />
        </Box>
    );
}
