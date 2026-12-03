<dialog id="payee-picker" class="payee-dialog" aria-labelledby="payee-picker-title">
    <div class="payee-dialog-heading">
        <div>
            <h2 id="payee-picker-title">Payees</h2>
            <p class="muted">Choose a payee to view their vouchers.</p>
        </div>
        <form method="dialog">
            <button class="button secondary payee-close" type="submit" aria-label="Close payees" autofocus>
                <svg class="interface-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
        </form>
    </div>
    <p class="muted" role="status" data-payee-load-status hidden></p>
    <a class="subtle-link" href="{{ route('vouchers.payees') }}" data-payee-fallback hidden>Open the Payees page</a>
    <div data-payee-content></div>
</dialog>
