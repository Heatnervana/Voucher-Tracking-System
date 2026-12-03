@php
    $libraryFilters = request()->routeIs('vouchers.index') ? ($filters ?? []) : [];
    $selectedYear = $libraryFilters['year'] ?? null;
    $currentNav = match (true) {
        request()->routeIs('vouchers.payees'), isset($libraryFilters['payee']) => 'payees',
        request()->routeIs('years.*') => 'years',
        request()->routeIs('vouchers.*') => 'vouchers',
        default => '',
    };
@endphp
<nav class="nav-links workspace-navigation" id="workspace-navigation" aria-label="Main navigation" data-workspace-navigation>
    <div class="workspace-nav-group" data-nav-group>
        <button type="button" class="workspace-nav-trigger workspace-nav-primary" title="Vouchers" aria-controls="vouchers-nav-choices" aria-expanded="false" @if ($currentNav === 'vouchers') data-current @endif hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/></svg>
            <span class="workspace-nav-label">Vouchers</span>
            <svg class="workspace-nav-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </button>
        <noscript><a class="workspace-nav-primary" href="{{ route('vouchers.index') }}" @if ($currentNav === 'vouchers') aria-current="page" @endif>Vouchers</a></noscript>
        <div class="workspace-nav-choices" id="vouchers-nav-choices" aria-hidden="true" inert>
            <a href="{{ route('vouchers.index') }}" @if (request()->routeIs('vouchers.index') && ! $selectedYear && empty($libraryFilters['utility_status']) && $currentNav === 'vouchers') aria-current="page" @endif>All vouchers</a>
            @can('manage-vouchers')
                <a href="{{ route('vouchers.index', ['utility_status' => 'missing']) }}" @if (isset($libraryFilters['utility_status'])) aria-current="page" @endif>
                    Needs category <span class="workspace-nav-count" data-nav-category-count>{{ $notificationCategoryCount }}</span>
                </a>
            @endcan
        </div>
    </div>
    <div class="workspace-nav-group" data-nav-group>
        <button type="button" class="workspace-nav-trigger workspace-nav-primary" title="Years" aria-controls="years-nav-choices" aria-expanded="false" @if ($currentNav === 'years') data-current @endif hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v5m8-5v5M4 11h16"/></svg>
            <span class="workspace-nav-label">Years</span>
            <svg class="workspace-nav-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </button>
        <noscript><a class="workspace-nav-primary" href="{{ route('years.index') }}" @if ($currentNav === 'years') aria-current="page" @endif>Years</a></noscript>
        <div class="workspace-nav-choices" id="years-nav-choices" aria-hidden="true" inert>
            <div class="workspace-nav-years">
                @foreach ($workspaceYears as $year)
                    <a href="{{ route('vouchers.index', [...$libraryFilters, 'year' => $year]) }}"
                        @if ($selectedYear == $year) aria-current="true" @endif>
                        {{ $year }}
                        @if ($selectedYear == $year)
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
                        @endif
                    </a>
                @endforeach
            </div>
            <a class="browse-years-link" href="{{ route('years.index') }}" @if (request()->routeIs('years.index')) aria-current="page" @endif>Browse all years</a>
        </div>
    </div>
    <a class="workspace-nav-primary" href="{{ route('vouchers.payees') }}" title="Payees" data-payee-picker-trigger @if ($currentNav === 'payees') aria-current="page" @endif>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="14" height="16" rx="2"/><path d="M4 8h3m-3 4h3m-3 4h3m3 0a3 3 0 0 1 6 0"/><circle cx="13" cy="10" r="2"/></svg>
        <span class="workspace-nav-label">Payees</span>
    </a>
    @can('manage-vouchers')
        <a class="workspace-nav-primary" href="{{ route('recycle-bin.index') }}" title="Recycle bin" @if (request()->routeIs('recycle-bin.*')) aria-current="page" @endif>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg>
            <span class="workspace-nav-label">Recycle bin</span>
        </a>
    @endcan
    @can('manage-accounts')
        <a class="workspace-nav-primary" href="{{ route('accounts.index') }}" title="Accounts" @if (request()->routeIs('accounts.*')) aria-current="page" @endif>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="8" r="3"/><path d="M4 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 2 4v2"/></svg>
            <span class="workspace-nav-label">Accounts</span>
        </a>
        <a class="workspace-nav-primary" href="{{ route('activity.index') }}" title="Activity history" @if (request()->routeIs('activity.*')) aria-current="page" @endif>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            <span class="workspace-nav-label">Activity history</span>
        </a>
    @endcan
</nav>
