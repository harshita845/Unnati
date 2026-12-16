import { useEffect, useState } from 'react';
import AppName from "@/components/AppName";
import {
    getCategories,
    getSubCategories,
    updateSubCategory,
    type Category,
    type SubCategory,
} from '../../../services/api/admin/adminProductService';

/** Drag subcategories of a category into the order the apps show them in, then save. */
export default function AdminSubcategoryOrder() {
    const [categories, setCategories] = useState<Category[]>([]);
    const [selectedCategory, setSelectedCategory] = useState('');
    const [subcategories, setSubcategories] = useState<SubCategory[]>([]);
    const [originalOrder, setOriginalOrder] = useState<SubCategory[]>([]);
    const [draggedItem, setDraggedItem] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

    useEffect(() => {
        getCategories()
            .then((res) => { if (res.success) setCategories(res.data || []); })
            .catch(() => setMessage({ type: 'error', text: 'Could not load categories. Please refresh the page.' }));
    }, []);

    const loadSubcategories = async (categoryId: string) => {
        setSubcategories([]);
        setOriginalOrder([]);
        if (!categoryId) return;
        setLoading(true);
        try {
            const res = await getSubCategories({ category: categoryId, sortBy: 'order', sortOrder: 'asc' });
            const list = res.success ? res.data || [] : [];
            setSubcategories(list);
            setOriginalOrder(list);
        } catch {
            setMessage({ type: 'error', text: 'Could not load subcategories.' });
        } finally {
            setLoading(false);
        }
    };

    const handleCategoryChange = (categoryId: string) => {
        setSelectedCategory(categoryId);
        setMessage(null);
        loadSubcategories(categoryId);
    };

    const handleDrop = (dropIndex: number) => {
        if (draggedItem === null || draggedItem === dropIndex) return;
        const next = [...subcategories];
        const [moved] = next.splice(draggedItem, 1);
        next.splice(dropIndex, 0, moved);
        setSubcategories(next);
        setDraggedItem(null);
    };

    const move = (index: number, delta: number) => {
        const to = index + delta;
        if (to < 0 || to >= subcategories.length) return;
        const next = [...subcategories];
        [next[index], next[to]] = [next[to], next[index]];
        setSubcategories(next);
    };

    const handleUpdateOrder = async () => {
        if (!selectedCategory) return setMessage({ type: 'error', text: 'Please select a category' });
        if (subcategories.length === 0) return setMessage({ type: 'error', text: 'No subcategories to update' });
        setSaving(true);
        setMessage(null);
        try {
            // Only the ones whose position changed are saved
            const changes = subcategories
                .map((s, i) => ({ s, order: i + 1 }))
                .filter(({ s, order }) => s.order !== order);
            await Promise.all(changes.map(({ s, order }) => updateSubCategory(s._id, { order })));
            const saved = subcategories.map((s, i) => ({ ...s, order: i + 1 }));
            setSubcategories(saved);
            setOriginalOrder(saved);
            setMessage({ type: 'ok', text: 'Subcategory order updated' });
        } catch (err: any) {
            setMessage({ type: 'error', text: err?.response?.data?.message || 'Could not save the order. Please try again.' });
        } finally {
            setSaving(false);
        }
    };

    const changed = subcategories.some((s, i) => originalOrder[i]?._id !== s._id);

    return (
        <div className="flex flex-col h-full bg-gray-50">
            <div className="flex-1 p-6">
                <div className="max-w-4xl mx-auto">
                    <div className="bg-white rounded-lg shadow-sm border border-neutral-200">
                        <div className="bg-[var(--primary-dark)] text-white px-6 py-4 rounded-t-lg">
                            <h2 className="text-lg font-semibold">Update Subcategory Order</h2>
                        </div>

                        <div className="p-6">
                            <div className="mb-6">
                                <label className="block text-sm font-bold text-neutral-800 mb-2">Select category</label>
                                <select
                                    value={selectedCategory}
                                    onChange={(e) => handleCategoryChange(e.target.value)}
                                    className="w-full px-3 py-2 border border-neutral-300 rounded focus:ring-2 focus:ring-[var(--primary-color)] focus:border-[var(--primary-color)] outline-none"
                                >
                                    <option value="">Select category</option>
                                    {categories.map((c) => (
                                        <option key={c._id} value={c._id}>{c.name}</option>
                                    ))}
                                </select>
                            </div>

                            {message && (
                                <div className={`mb-4 px-4 py-2 rounded text-sm ${message.type === 'ok' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
                                    {message.text}
                                </div>
                            )}

                            {loading && <div className="mb-6 text-center py-8 text-neutral-400">Loading…</div>}

                            {!loading && subcategories.length > 0 && (
                                <div className="mb-6 space-y-3">
                                    {subcategories.map((sub, index) => (
                                        <div
                                            key={sub._id}
                                            draggable
                                            onDragStart={(e) => { setDraggedItem(index); e.dataTransfer.effectAllowed = 'move'; }}
                                            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                                            onDrop={(e) => { e.preventDefault(); handleDrop(index); }}
                                            onDragEnd={() => setDraggedItem(null)}
                                            className={`flex items-center justify-between p-4 bg-gray-100 rounded-lg cursor-move transition-all ${draggedItem === index ? 'opacity-50' : 'hover:bg-gray-200'}`}
                                        >
                                            <span className="text-sm font-medium text-neutral-800 flex-1">{sub.name}</span>
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs text-neutral-500">#{index + 1}</span>
                                                <button type="button" onClick={() => move(index, -1)} disabled={index === 0} className="px-2 text-neutral-500 disabled:opacity-30" aria-label="Move up">▲</button>
                                                <button type="button" onClick={() => move(index, 1)} disabled={index === subcategories.length - 1} className="px-2 text-neutral-500 disabled:opacity-30" aria-label="Move down">▼</button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {!loading && selectedCategory && subcategories.length === 0 && (
                                <div className="mb-6 text-center py-8 text-neutral-400">No subcategories found for this category.</div>
                            )}

                            <div className="bg-[var(--primary-alpha-10)] px-4 py-3 rounded-lg flex gap-3">
                                <button
                                    onClick={handleUpdateOrder}
                                    disabled={saving || !changed}
                                    className="flex-1 bg-[var(--primary-dark)] hover:bg-[var(--primary-darker)] text-white px-4 py-2 rounded font-medium transition-colors disabled:opacity-50"
                                >
                                    {saving ? 'Saving…' : 'Update Subcategory Order'}
                                </button>
                                <button
                                    onClick={() => { setSubcategories([...originalOrder]); setMessage(null); }}
                                    disabled={!changed}
                                    className="flex-1 bg-white border-2 border-red-500 text-red-500 hover:bg-red-50 px-4 py-2 rounded font-medium transition-colors disabled:opacity-50"
                                >
                                    Reset Order
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <footer className="text-center py-4 text-sm text-neutral-600 border-t border-neutral-200 bg-white">
                Copyright © {new Date().getFullYear()}. Developed By{' '}
                <span className="text-[var(--primary-dark)]"><AppName /></span>
            </footer>
        </div>
    );
}
