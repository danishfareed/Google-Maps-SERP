import { useState, useRef, useEffect, useId } from 'react';
import { ChevronDown, Search, Check, Loader2 } from 'lucide-react';

interface Option {
    label: string;
    value: string;
    emoji?: string;
    hint?: string;
}

interface ComboboxProps {
    options: Option[];
    value?: string;
    onChange: (value: string) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    isLoading?: boolean;
    disabled?: boolean;
    className?: string;
    /** Accessible name when no visible label points at `id`. */
    label?: string;
    id?: string;
}

/** Long lists (a state can have thousands of cities) are cut; typing narrows them down. */
const MAX_VISIBLE = 200;

export function Combobox({
    options = [],
    value,
    onChange,
    placeholder = 'Select...',
    searchPlaceholder = 'Search...',
    isLoading = false,
    disabled = false,
    className = '',
    label,
    id
}: ComboboxProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const listId = useId();

    const query = search.trim().toLowerCase();
    // Names that start with the query come first: "York" should not hide behind "New York".
    const matches = query
        ? options
            .filter(opt => opt.label.toLowerCase().includes(query))
            .sort((a, b) => Number(b.label.toLowerCase().startsWith(query)) - Number(a.label.toLowerCase().startsWith(query)))
        : options;
    const visible = matches.slice(0, MAX_VISIBLE);

    const selectedOption = options.find(opt => opt.value === value);

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [isOpen]);

    useEffect(() => {
        if (isOpen) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
    }, [isOpen, activeIndex]);

    const open = () => {
        setSearch('');
        setActiveIndex(Math.max(0, options.slice(0, MAX_VISIBLE).findIndex(opt => opt.value === value)));
        setIsOpen(true);
    };

    const close = () => {
        setIsOpen(false);
        buttonRef.current?.focus();
    };

    const choose = (option: Option) => {
        onChange(option.value);
        close();
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                setActiveIndex(i => Math.min(i + 1, visible.length - 1));
                break;
            case 'ArrowUp':
                event.preventDefault();
                setActiveIndex(i => Math.max(i - 1, 0));
                break;
            case 'Enter':
                event.preventDefault();
                if (visible[activeIndex]) choose(visible[activeIndex]);
                break;
            case 'Escape':
                event.preventDefault();
                event.stopPropagation();
                close();
                break;
            case 'Tab':
                setIsOpen(false);
                break;
        }
    };

    return (
        <div className={`relative ${className}`} ref={containerRef}>
            <button
                ref={buttonRef}
                id={id}
                type="button"
                onClick={() => (isOpen ? close() : open())}
                onKeyDown={(e) => {
                    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                        e.preventDefault();
                        open();
                    }
                }}
                disabled={disabled}
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-label={label ? `${label}: ${selectedOption?.label ?? placeholder}` : undefined}
                className={`
                    w-full flex items-center justify-between gap-2 px-3 py-2 text-sm border rounded-lg bg-white
                    focus:outline-none focus:ring-2 focus:ring-blue-500
                    ${disabled ? 'opacity-50 cursor-not-allowed bg-gray-50' : 'cursor-pointer hover:border-gray-400'}
                    ${isOpen ? 'ring-2 ring-blue-500 border-blue-500' : 'border-gray-300'}
                `}
            >
                <span className="flex items-center gap-2 min-w-0">
                    {selectedOption ? (
                        <>
                            {selectedOption.emoji && <span>{selectedOption.emoji}</span>}
                            <span className="text-gray-900 truncate">{selectedOption.label}</span>
                        </>
                    ) : (
                        <span className="text-gray-500 truncate">{placeholder}</span>
                    )}
                </span>
                {isLoading ? (
                    <Loader2 size={16} className="shrink-0 text-gray-400 animate-spin" />
                ) : (
                    <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                )}
            </button>

            {isOpen && (
                <div className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-50 overflow-hidden">
                    <div className="p-2 border-b border-gray-100 relative">
                        <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                            type="text"
                            role="combobox"
                            aria-expanded
                            aria-controls={listId}
                            aria-activedescendant={visible[activeIndex] ? `${listId}-${activeIndex}` : undefined}
                            aria-label={searchPlaceholder}
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setActiveIndex(0); }}
                            onKeyDown={handleKeyDown}
                            placeholder={searchPlaceholder}
                            className="w-full pl-8 pr-2 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-md focus:outline-none focus:border-blue-500 text-gray-900 placeholder:text-gray-500"
                            autoFocus
                        />
                    </div>
                    <div className="max-h-60 overflow-y-auto" role="listbox" id={listId} ref={listRef}>
                        {visible.map((opt, i) => (
                            <div
                                key={`${opt.value}-${i}`}
                                id={`${listId}-${i}`}
                                role="option"
                                aria-selected={opt.value === value}
                                data-active={i === activeIndex}
                                onMouseEnter={() => setActiveIndex(i)}
                                onClick={() => choose(opt)}
                                className={`
                                    flex items-center justify-between gap-2 px-3 py-2 text-sm cursor-pointer
                                    ${opt.value === value ? 'text-blue-700 font-medium' : 'text-gray-700'}
                                    ${i === activeIndex ? 'bg-blue-50' : ''}
                                `}
                            >
                                <span className="flex items-center gap-2 min-w-0">
                                    {opt.emoji && <span>{opt.emoji}</span>}
                                    <span className="truncate">{opt.label}</span>
                                </span>
                                <span className="flex items-center gap-2 shrink-0">
                                    {opt.hint && <span className="text-xs text-gray-500">{opt.hint}</span>}
                                    {opt.value === value && <Check size={14} className="text-blue-600" />}
                                </span>
                            </div>
                        ))}
                        {matches.length > visible.length && (
                            <div className="px-3 py-2 text-center text-xs text-gray-500">
                                {matches.length - visible.length} more. Type to narrow the list.
                            </div>
                        )}
                        {matches.length === 0 && (
                            <div className="px-3 py-4 text-center text-xs text-gray-500">
                                No results found
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
