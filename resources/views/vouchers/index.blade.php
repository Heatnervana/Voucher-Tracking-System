@extends('layouts.app')
@section('title', 'Vouchers')
@section('content')
@php
    $canManage = auth()->user()->can('manage-vouchers');
    $hasFilters = collect($filters)->contains(fn ($value) => $value !== null && $value !== '');
    $selectedVoucher = $vouchers->first();
    $filterChips = [
        'q' => 'Search',
        'payee' => 'Payee',
        'year' => 'Year',
        'type' => 'Folder',
        'month' => 'Month',
        'category' => 'Category',
        'amount_status' => 'Amount needed',
        'utility_status' => 'Needs category',
        'needs_review' => 'Needs review',
    ];
@endphp
<header class="voucher-library-header">
    <div class="voucher-library-heading">
        <div>
            <div class="workspace-title"><h1>Voucher library</h1>@include('vouchers.cargo-harbor')</div>
            <p class="muted">{{ number_format($vouchers->total()) }} {{ $hasFilters ? 'matching' : 'stored' }} {{ $vouchers->total() === 1 ? 'voucher' : 'vouchers' }}. Search by DV number, Check / ADA, or payee.</p>
        </div>
        @if ($canManage)
            <a class="button primary workspace-upload" href="{{ route('vouchers.create') }}">
                <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></svg>
                Upload vouchers
            </a>
        @endif
    </div>
    <form method="GET" action="{{ route('vouchers.index') }}" class="panel filters library-filters" role="search" aria-label="Voucher library">
        <div class="library-search-row">
            <label class="search-field">
                <span class="sr-only">Search vouchers</span>
                <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></svg>
                <input name="q" value="{{ $filters['q'] ?? '' }}" placeholder="Search vouchers">
            </label>
            <button class="button secondary" type="submit">Search</button>
        </div>
        <div class="filter-fields workspace-filter-fields">
            <label>Folder<select name="type"><option value="">All folders</option><option @selected(($filters['type'] ?? '') === 'ADA')>ADA</option><option @selected(($filters['type'] ?? '') === 'CHECK')>CHECK</option></select></label>
            <label>Year<select name="year"><option value="">All years</option>@foreach ($years as $year)<option value="{{ $year }}" @selected(($filters['year'] ?? '') == $year)>{{ $year }}</option>@endforeach</select></label>
            <label>Month<select name="month"><option value="">All months</option>@foreach (range(1, 12) as $month)<option value="{{ $month }}" @selected(($filters['month'] ?? '') == $month)>{{ \Carbon\Carbon::create()->month($month)->format('F') }}</option>@endforeach</select></label>
            <label>Category
                <select name="category">
                    <option value="">All categories</option>
                    <option value="electricity" @selected(($filters['category'] ?? '') === 'electricity')>Electricity</option>
                    <option value="water" @selected(($filters['category'] ?? '') === 'water')>Water</option>
                </select>
            </label>
            @if ($canManage)
                <label>Amount status<select name="amount_status"><option value="">All amounts</option><option value="missing" @selected(($filters['amount_status'] ?? '') === 'missing')>Amount needed</option></select></label>
            @endif
        </div>
        @foreach (['payee', 'utility_status', 'needs_review'] as $hiddenFilter)
            @if (isset($filters[$hiddenFilter]))<input type="hidden" name="{{ $hiddenFilter }}" value="{{ $filters[$hiddenFilter] }}">@endif
        @endforeach
        @if ($hasFilters)
            <ul class="workspace-filter-chips" aria-label="Applied filters">
                @foreach ($filterChips as $key => $label)
                    @continue(! isset($filters[$key]) || $filters[$key] === '')
                    @php($chip = match ($key) {
                        'month' => $label.' · '.\Carbon\Carbon::create()->month((int) $filters[$key])->format('F'),
                        'category' => $label.' · '.\App\VoucherUtilityCategory::LABELS[$filters[$key]],
                        'amount_status', 'utility_status', 'needs_review' => $label,
                        default => $label.' · '.$filters[$key],
                    })
                    <li><a href="{{ route('vouchers.index', array_diff_key($filters, [$key => true])) }}" aria-label="Remove {{ $chip }}">
                        {{ $chip }} <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
                    </a></li>
                @endforeach
                <li><a class="clear-filters" href="{{ route('vouchers.index') }}">Clear search and filters</a></li>
            </ul>
        @endif
    </form>
</header>
@if ($canManage)
    <div id="missing-amount-notice" class="notice" @if ($missingAmountCount === 0) hidden @endif><strong>@if ($missingAmountCount > 0){{ $missingAmountCount }} voucher(s) need an amount.@endif</strong> <a class="subtle-link" href="{{ route('vouchers.index', ['amount_status' => 'missing']) }}">View vouchers missing amounts</a></div>
    <div id="missing-category-notice" class="notice" @if ($missingCategoryCount === 0) hidden @endif><strong>@if ($missingCategoryCount > 0){{ $missingCategoryCount }} voucher(s) need a category.@endif</strong> <a class="subtle-link" href="{{ route('vouchers.index', ['utility_status' => 'missing']) }}">View vouchers needing a category</a></div>
@endif
<div class="library-results">
<section class="panel table-panel library-table"><div class="panel-heading"><div><h2>Stored vouchers</h2><p class="muted">{{ number_format($vouchers->total()) }} {{ $vouchers->total() === 1 ? 'record' : 'records' }}</p></div></div>
<details id="record-management" class="record-management"
    data-selection-key="{{ hash('sha256', csrf_token().'|'.auth()->id()) }}"
    data-review="{{ route('vouchers.review') }}" @if (session('selection_cleared')) data-cleared @endif>
    <summary>{{ $canManage ? 'Manage records' : 'Download records' }}</summary>
    <div class="selection-toolbar">
        <label class="pdf-selection"><input id="select-page-pdfs" type="checkbox" @disabled($vouchers->isEmpty())> Select all on this page</label>
        <strong id="selected-pdf-count" role="status">0 PDFs selected</strong>
        <button id="download-selected" class="button secondary" type="button" disabled>Download selected</button>
        <button id="clear-selection" class="button secondary" type="button" disabled>Clear selection</button>
        @if ($canManage)
            <button id="delete-selected-button" class="button danger" type="button" disabled>Delete selected</button>
            <form id="delete-selected-form" method="POST" action="{{ route('vouchers.destroy-selected') }}" hidden>
                @csrf @method('DELETE')
                <input type="hidden" name="scope" value="selected">
                <input type="hidden" name="selection">
                <input type="hidden" name="snapshot">
            </form>
        @endif
        <p class="muted">Checked PDFs stay selected across pages and searches in this tab. Review the list before you confirm.</p>
    </div>
    <form id="period-selection" class="period-download">
        <div><strong>Download by year or month</strong><p class="muted">This includes every voucher in the period and folder, regardless of your search or checkboxes.</p></div>
        <label>Download year<select name="download_year" required>
            <option value="">Choose year</option>
            @foreach ($years as $year)<option value="{{ $year }}" @selected(($filters['year'] ?? '') == $year)>{{ $year }}</option>@endforeach
        </select></label>
        <label>Download month<select name="download_month">
            <option value="">All months</option>
            @foreach (range(1, 12) as $month)<option value="{{ $month }}" @selected(($filters['month'] ?? '') == $month)>{{ \Carbon\Carbon::create()->month($month)->format('F') }}</option>@endforeach
        </select></label>
        <label>Download folder<select name="download_type">
            <option value="">All folders</option>
            @foreach (['ADA', 'CHECK'] as $type)<option @selected(($filters['type'] ?? '') === $type)>{{ $type }}</option>@endforeach
        </select></label>
        <button class="button secondary" type="submit">Review period</button>
    </form>
    <p id="selection-error" class="notice error" role="alert" hidden></p>
    <dialog id="voucher-review" aria-labelledby="review-heading" class="voucher-review">
        <h2 id="review-heading">Review vouchers</h2>
        <p id="review-total" role="status"></p>
        <ul aria-label="Vouchers in this batch" tabindex="0"></ul>
        <form id="download-archive" method="POST" action="{{ route('vouchers.archive') }}" class="button-row">
            @csrf
            @foreach (['scope', 'selection', 'year', 'month', 'type', 'snapshot'] as $field)
                <input type="hidden" name="{{ $field }}" disabled>
            @endforeach
            <button class="button secondary" type="button" data-dismiss-review autofocus>Cancel</button>
            <button class="button secondary" type="submit" data-confirm-review disabled>Download ZIP</button>
        </form>
    </dialog>
@if ($canManage && isset($filters['year'], $filters['type']))
    <section class="panel bulk-delete-panel" aria-label="Delete saved vouchers by folder or month">
        <div><strong>Delete by folder or month</strong><p class="muted">These PDFs will move to the recycle bin. An administrator can restore them later.</p></div>
        <div class="bulk-delete-actions">
            @if (isset($filters['month']))
                @php($monthName = \Carbon\Carbon::create()->month((int) $filters['month'])->format('F'))
                <form method="POST" action="{{ route('vouchers.destroy-month') }}" data-confirm="Move {{ $monthCount }} voucher(s) and PDF(s) from {{ $filters['year'] }} / {{ $filters['type'] }} / {{ $monthName }} to the recycle bin?">@csrf @method('DELETE')<input type="hidden" name="year" value="{{ $filters['year'] }}"><input type="hidden" name="type" value="{{ $filters['type'] }}"><input type="hidden" name="month" value="{{ $filters['month'] }}"><button class="button danger" type="submit" @disabled($monthCount === 0)>Delete {{ $monthName }} ({{ $monthCount }})</button></form>
            @endif
            <form method="POST" action="{{ route('vouchers.destroy-folder') }}" data-confirm="Move all {{ $folderCount }} voucher(s) and PDF(s) from the {{ $filters['year'] }} / {{ $filters['type'] }} folder, across every month, to the recycle bin?">@csrf @method('DELETE')<input type="hidden" name="year" value="{{ $filters['year'] }}"><input type="hidden" name="type" value="{{ $filters['type'] }}"><button class="button danger" type="submit" @disabled($folderCount === 0)>Delete entire {{ $filters['year'] }} / {{ $filters['type'] }} folder ({{ $folderCount }})</button></form>
        </div>
    </section>
@endif
    </details>
    <div class="table-scroll"><table role="table" class="voucher-table"><thead><tr role="row"><th scope="col" class="management-cell">Select</th><th scope="col">DV number</th><th scope="col">Check / ADA</th><th scope="col">Payee</th><th scope="col" class="amount">Amount</th><th scope="col">Folder</th><th scope="col">Month</th><th scope="col">Actions</th></tr></thead><tbody role="rowgroup">
    @forelse ($vouchers as $voucher)
        @php($voucherMonth = \Carbon\Carbon::create()->month($voucher->month)->format('F'))
        <tr role="row" class="voucher-record" data-voucher-preview data-preview-folder="{{ $voucher->type }}" data-preview-period="{{ $voucherMonth }} {{ $voucher->year }}">
            <td role="cell" class="management-cell"><label class="pdf-selection"><input type="checkbox" value="{{ $voucher->id }}" data-select-pdf><span class="sr-only">Select PDF for DV {{ $voucher->dv_number }}, {{ $voucher->payee }}</span></label></td>
            <td role="cell" class="voucher-dv" data-label="DV number"><a class="record-link" href="{{ route('vouchers.show', $voucher) }}">{{ $voucher->dv_number }}</a></td><td role="cell" class="voucher-check" data-label="Check / ADA">{{ $voucher->checkada_no }}</td><td role="cell" class="voucher-payee" data-label="Payee"><span data-library-payee>{{ $voucher->payee }}</span>@if (in_array($voucher->utility_category, ['electricity', 'water'], true)) <span class="tag">{{ \App\VoucherUtilityCategory::LABELS[$voucher->utility_category] }}</span>@endif</td><td role="cell" class="amount" data-label="Amount" data-saved-amount data-saved-voucher-id="{{ $voucher->id }}">@if ($voucher->amount === null)<span class="tag">{{ $voucher->amount_status === 'pending' ? 'Reading amount…' : 'Amount needed' }}</span>@else PHP {{ number_format((float) $voucher->amount, 2) }}@endif</td><td role="cell" class="voucher-folder" data-label="Folder"><span class="tag">{{ $voucher->type }}</span><span class="muted">{{ $voucher->year }}</span></td>
            <td role="cell" class="voucher-month" data-label="Month">{{ $voucherMonth }}</td>
            <td role="cell" class="voucher-actions">
                <div class="voucher-action-list">
                    <button type="button" class="voucher-preview-button" data-select-preview aria-label="Preview DV {{ $voucher->dv_number }}" aria-controls="voucher-preview" aria-pressed="false" title="Preview voucher" hidden>
                        <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
                    </button>
                    <a class="subtle-link" href="{{ route('vouchers.show', $voucher) }}" aria-label="Open PDF for DV {{ $voucher->dv_number }}">Open PDF</a>
                    @if ($canManage)<form class="management-action" method="POST" action="{{ route('vouchers.destroy', $voucher) }}" data-confirm="Move this saved PDF and voucher to the recycle bin?">@csrf @method('DELETE')<button class="text-danger" type="submit" aria-label="Delete PDF for DV {{ $voucher->dv_number }}">Delete</button></form>@endif
                </div>
            </td>
        </tr>
    @empty<tr><td colspan="8" class="empty-state">
        @if ($hasFilters)
            <strong>No vouchers match your search</strong><span>Try another number or payee, or clear the filters to see all vouchers.</span><a class="button secondary" href="{{ route('vouchers.index') }}">Clear search and filters</a>
        @else
            <strong>No vouchers here yet</strong>@if ($canManage)<span>Upload PDFs to start your library.</span><a class="button secondary" href="{{ route('vouchers.create') }}">Upload PDFs</a>@else<span>Ask your administrator to upload the voucher records.</span>@endif
        @endif
    </td></tr>@endforelse
    </tbody></table></div>
    @php($visiblePages = collect([1, $vouchers->currentPage() - 1, $vouchers->currentPage(), $vouchers->currentPage() + 1, $vouchers->lastPage()])->filter(fn ($page) => $page >= 1 && $page <= $vouchers->lastPage())->unique()->sort()->values())
    <nav class="voucher-pagination" aria-label="Voucher library pages"><p>Page <strong>{{ $vouchers->currentPage() }}</strong> of <strong>{{ $vouchers->lastPage() }}</strong> <span>({{ $vouchers->total() }} vouchers)</span></p>@if ($vouchers->hasPages())<div class="voucher-page-controls">@if ($vouchers->onFirstPage())<span class="button secondary" aria-disabled="true">Previous</span>@else<a class="button secondary" href="{{ $vouchers->previousPageUrl() }}">Previous</a>@endif @php($lastVisiblePage = 0) @foreach ($visiblePages as $pageNumber) @if ($pageNumber - $lastVisiblePage > 1)<span class="voucher-page-ellipsis" aria-hidden="true">...</span>@endif<a class="button secondary voucher-page-number" href="{{ $vouchers->url($pageNumber) }}" @if ($pageNumber === $vouchers->currentPage()) aria-current="page" @endif aria-label="Page {{ $pageNumber }}">{{ $pageNumber }}</a>@php($lastVisiblePage = $pageNumber) @endforeach @if ($vouchers->hasMorePages())<a class="button secondary" href="{{ $vouchers->nextPageUrl() }}">Next</a>@else<span class="button secondary" aria-disabled="true">Next</span>@endif</div>@endif</nav>
</section>
@if ($selectedVoucher)
    <aside id="voucher-preview" class="panel voucher-preview" aria-labelledby="voucher-preview-heading" hidden>
        <div class="voucher-preview-heading">
            <div class="workspace-preview-toolbar">
                <h2 id="voucher-preview-heading" tabindex="-1">Selected voucher</h2>
                <button class="button secondary preview-close" type="button" data-close-preview aria-label="Close voucher details">
                    <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
                </button>
            </div>
            <p data-preview-title aria-live="polite">{{ $selectedVoucher->payee }}</p>
            <p class="preview-amount" data-preview-amount>{{ $selectedVoucher->amount !== null ? 'PHP '.number_format((float) $selectedVoucher->amount, 2) : ($selectedVoucher->amount_status === 'pending' ? 'Reading amount…' : 'Amount needed') }}</p>
        </div>
        <dl class="preview-metadata">
            <div><dt>DV number</dt><dd data-preview-dv>{{ $selectedVoucher->dv_number }}</dd></div>
            <div><dt>Check / ADA</dt><dd data-preview-check>{{ $selectedVoucher->checkada_no }}</dd></div>
            <div><dt>Folder</dt><dd data-preview-type>{{ $selectedVoucher->type }}</dd></div>
            <div><dt>Period</dt><dd data-preview-period-value>{{ \Carbon\Carbon::create()->month($selectedVoucher->month)->format('F') }} {{ $selectedVoucher->year }}</dd></div>
        </dl>
        <a class="button secondary" data-preview-open href="{{ route('vouchers.show', $selectedVoucher) }}">Open PDF</a>
    </aside>
@endif
</div>
@endsection
