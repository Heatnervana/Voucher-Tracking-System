<?php

namespace App;

use App\Models\Voucher;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

final class VoucherBatch
{
    /**
     * @param  list<array{id:int,dv:string,check:string,payee:string,folder:string}>  $records
     * @param  list<array{path:string,name:string,size:int,modified:int}>  $files
     */
    private function __construct(
        public readonly array $records,
        public readonly array $files,
        public readonly string $label,
        public readonly string $snapshot,
    ) {}

    public static function fromRequest(Request $request, bool $onlySelected = false): self
    {
        $request->validate(['scope' => ['required', $onlySelected ? 'in:selected' : 'in:selected,period']]);
        $query = Voucher::query()->orderBy('id');
        $ids = null;
        $label = 'selected';
        if ($request->input('scope') === 'selected') {
            $request->validate(['selection' => ['required', 'string', 'max:200000']]);
            $ids = json_decode($request->input('selection'), false, 2);
            if (! is_array($ids) || ! $ids || count($ids) > 10000 ||
                array_filter($ids, fn (mixed $id): bool => ! is_int($id) || $id < 1) ||
                count(array_unique($ids)) !== count($ids)) {
                throw ValidationException::withMessages(['selection' => 'Select between 1 and 10,000 different vouchers.']);
            }
            $query->whereIntegerInRaw('id', $ids);
        } else {
            $data = $request->validate([
                'year' => ['required', 'integer', 'exists:years,year'],
                'month' => ['nullable', 'integer', 'between:1,12'],
                'type' => ['nullable', 'in:CHECK,ADA'],
            ]);
            $label = (string) (int) $data['year'];
            $query->where('year', $data['year']);
            if (isset($data['month'])) {
                $query->where('month', $data['month']);
                $label .= sprintf('-%02d', $data['month']);
            }
            if (isset($data['type'])) {
                $query->where('type', $data['type']);
                $label .= '-'.$data['type'];
            }
        }

        $disk = Storage::disk('local');
        $root = realpath($disk->path('vouchers'));
        $files = $records = $names = [];
        $vouchers = $query->get(['id', 'dv_number', 'checkada_no', 'payee', 'type', 'year', 'month', 'file_path']);
        if ($ids !== null && $vouchers->count() !== count($ids)) {
            throw ValidationException::withMessages(['selection' => 'A selected voucher is no longer available. Clear the selection and choose again.']);
        }
        if ($vouchers->isEmpty()) {
            throw ValidationException::withMessages(['year' => 'No vouchers were found for that period and folder.']);
        }

        foreach ($vouchers as $voucher) {
            $path = realpath($disk->path($voucher->file_path));
            if (! $root || ! $path || ! str_starts_with($path, $root.DIRECTORY_SEPARATOR)
                || ! is_file($path) || ! is_readable($path) || strtolower(pathinfo($path, PATHINFO_EXTENSION)) !== 'pdf'
                || ! in_array($voucher->type, ['ADA', 'CHECK'], true)
                || ($size = filesize($path)) === false || $size === 0 || $size >= 0xFFFFFFFF) {
                throw ValidationException::withMessages(['selection' => "PDF unavailable for DV {$voucher->dv_number}. Please contact the administrator."]);
            }
            $folder = sprintf('%d/%s/%02d', $voucher->year, $voucher->type, $voucher->month);
            $name = $folder.'/'.basename($path);
            $copy = 1;
            while (isset($names[mb_strtolower($name)])) {
                $name = $folder.'/'.pathinfo($path, PATHINFO_FILENAME).' ('.(++$copy).').pdf';
            }
            $names[mb_strtolower($name)] = true;
            $files[] = ['path' => $path, 'name' => $name, 'size' => $size, 'modified' => (int) filemtime($path)];
            $records[] = ['id' => $voucher->id, 'dv' => $voucher->dv_number, 'check' => $voucher->checkada_no,
                'payee' => $voucher->payee, 'folder' => $folder];
        }

        return new self($records, $files, $label, hash_hmac('sha256', serialize([$label, $records, $files]), $request->session()->token()));
    }

    public function verifyReview(Request $request): void
    {
        if (! is_string($request->input('snapshot')) || ! hash_equals($this->snapshot, $request->input('snapshot'))) {
            throw ValidationException::withMessages(['snapshot' => 'Review the current vouchers again before continuing.']);
        }
    }
}
