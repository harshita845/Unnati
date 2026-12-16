import { useEffect, useState } from 'react';
import api from './config';
import { useLiveTick } from '../../utils/liveData';

/** Texts the admin writes for the apps: FAQs and the app policies */
export interface PublicFAQ {
  _id: string;
  question: string;
  answer: string;
}

export interface PublicPolicy {
  title: string;
  content: string;
  updatedAt: string;
}

export const getPublicFAQs = async (): Promise<PublicFAQ[]> =>
  (await api.get('/customer/faqs')).data.data || [];

/** The saved policy of an app; null until the admin saves one. Updates live. */
export const useAppPolicy = (type: 'customer' | 'delivery') => {
  const [policy, setPolicy] = useState<PublicPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const liveTick = useLiveTick(['pages', 'settings']);
  useEffect(() => {
    let cancelled = false;
    api
      .get(`/customer/policy/${type}`)
      .then((res) => !cancelled && setPolicy(res.data.data || null))
      .catch(() => undefined) // keep what is on screen
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [type, liveTick]);
  return { policy, loading };
};

export interface PublicStats { products: number; sellers: number; customers: number }
/** Real counts for the About Us page */
export const getPublicStats = async (): Promise<PublicStats | null> =>
  (await api.get('/customer/stats')).data.data || null;
