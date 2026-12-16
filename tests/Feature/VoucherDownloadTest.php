<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\Voucher;
use App\Models\VoucherYear;
use App\VoucherZip;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;
use ZipArchive;

class VoucherDownloadTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        VoucherYear::create(['year' => 2026]);
        VoucherYear::create(['year' => 2025]);
    }

    private function signIn(bool $admin = false): User
    {
        $user = User::create(['username' => 'reader', 'name' => 'Reader', 'password' => 'Temporary123!']);
        $user->forceFill(['is_admin' => $admin, 'must_change_password' => false])->save();
        $this->actingAs($user);

        return $user;
    }

    private function savePdf(int $number, int $year = 2026, int $month = 4, string $type = 'CHECK'): Voucher
    {
        $path = sprintf('vouchers/%d/%s/%02d/%d.pdf', $year, $type, $month, $number);
        Storage::disk('local')->put($path, "%PDF-1.4 $number");

        return Voucher::create(['checkada_no' => (string) $number, 'dv_number' => '7000'.$number,
            'payee' => 'Sample '.$number, 'year' => $year, 'type' => $type, 'month' => $month,
            'file_path' => $path, 'uploaded_by' => auth()->id()]);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_selection_across_pages_downloads_only_reviewed_pdfs_and_logs_actor(bool $admin): void
    {
        $user = $this->signIn($admin);
        $ids = [];
        foreach (range(1, 22) as $number) {
            $ids[] = $this->savePdf($number)->id;
        }
        unset($ids[1]);
        $request = ['scope' => 'selected', 'selection' => json_encode(array_values($ids))];
        $review = $this->postJson(route('vouchers.review'), $request)->assertOk()
            ->assertJsonCount(21, 'records')->assertJsonPath('count', 21)->assertJsonMissing(['payee' => 'Sample 2'])
            ->assertDontSee('vouchers/2026')->json();
        $this->assertGreaterThan(0, $review['bytes']);
        $response = $this->post(route('vouchers.archive'), $request + ['snapshot' => $review['snapshot']])
            ->assertOk()->assertDownload('Vouchers-selected.zip')->assertHeader('Content-Type', 'application/zip');
        $body = $response->streamedContent();
        $response->assertHeader('Content-Length', (string) strlen($body));
        $this->assertStringStartsWith("PK\x03\x04", $body);
        $this->assertStringNotContainsString('04/2.pdf', $body);
        $this->assertStringContainsString('04/22.pdf', $body);
        $this->assertDatabaseHas('activity_logs', ['action' => 'voucher.archive', 'actor_id' => $user->id, 'subject_label' => '21 PDFs · selected']);
        if (class_exists(ZipArchive::class)) {
            $zip = new ZipArchive;
            $file = storage_path('download.zip');
            file_put_contents($file, $body);
            $this->assertTrue($zip->open($file, ZipArchive::CHECKCONS));
            $this->assertSame(21, $zip->numFiles);
            $this->assertSame('%PDF-1.4 22', $zip->getFromName('2026/CHECK/04/22.pdf'));
            $zip->close();
        }
    }

    public function test_period_scope_respects_year_month_and_folder_and_excludes_deleted(): void
    {
        $this->signIn();
        $this->savePdf(1);
        $this->savePdf(2, type: 'ADA');
        $this->savePdf(3, month: 6);
        $this->savePdf(4, year: 2025);
        $this->savePdf(5)->delete();
        $request = ['scope' => 'period', 'year' => 2026];
        $this->postJson(route('vouchers.review'), $request)->assertJsonPath('count', 3);
        $request['month'] = 4;
        $this->postJson(route('vouchers.review'), $request)->assertJsonPath('count', 2);
        $request['type'] = 'ADA';
        $review = $this->postJson(route('vouchers.review'), $request)->assertJsonPath('count', 1)->json();
        $response = $this->post(route('vouchers.archive'), $request + ['snapshot' => $review['snapshot']])->assertOk();
        $this->assertStringContainsString('2026/ADA/04/2.pdf', $response->streamedContent());
        $this->savePdf(6, type: 'ADA');
        $this->postJson(route('vouchers.archive'), $request + ['snapshot' => $review['snapshot']])->assertUnprocessable();
    }

    public function test_rejects_guests_missing_duplicates_invalid_scopes_and_unreviewed_archives(): void
    {
        foreach (['vouchers.review', 'vouchers.archive'] as $route) {
            $this->postJson(route($route))->assertUnauthorized();
        }
        $this->signIn();
        $voucher = $this->savePdf(1);
        $this->savePdf(2)->delete();
        $this->postJson(route('vouchers.archive'), ['scope' => 'period', 'year' => 2026])->assertUnprocessable();
        foreach (['[]', '[1,1]', '[0]', '[1,2]', '["1 or 2"]', '{}', 'bad'] as $selection) {
            $this->postJson(route('vouchers.review'), ['scope' => 'selected', 'selection' => $selection])->assertUnprocessable();
        }
        foreach ([[], ['month' => 4], ['year' => 2026, 'month' => 13], ['year' => 2026, 'type' => '../']] as $filters) {
            $this->postJson(route('vouchers.review'), ['scope' => 'period'] + $filters)->assertUnprocessable();
        }
        Storage::disk('local')->delete($voucher->file_path);
        $this->postJson(route('vouchers.review'), ['scope' => 'period', 'year' => 2026])->assertUnprocessable();
        $this->assertDatabaseMissing('activity_logs', ['action' => 'voucher.archive']);
    }

    public function test_zip_length_includes_large_archive_offsets_without_creating_large_files(): void
    {
        $files = array_fill(0, 10, ['name' => 'a.pdf', 'size' => 500000000]);
        $this->assertSame(5000001130, (new VoucherZip)->length($files));
    }

    public function test_names_are_unique_and_review_cannot_be_reused_after_a_selection_changes(): void
    {
        $this->signIn();
        $first = $this->savePdf(1);
        $second = $this->savePdf(2);
        $path = 'vouchers/previous/1.pdf';
        Storage::disk('local')->move($second->file_path, $path);
        $second->update(['file_path' => $path]);
        $data = ['scope' => 'selected', 'selection' => json_encode([$first->id, $second->id])];
        $data['snapshot'] = $this->postJson(route('vouchers.review'), $data)->assertOk()->json('snapshot');
        $zip = $this->post(route('vouchers.archive'), $data)->assertOk()->streamedContent();
        $this->assertStringContainsString('04/1.pdf', $zip);
        $this->assertStringContainsString('04/1 (2).pdf', $zip);
        $data['selection'] = json_encode([$first->id]);
        $this->postJson(route('vouchers.archive'), $data)->assertUnprocessable();
    }

    public function test_admin_can_recycle_a_reviewed_selection_larger_than_one_page(): void
    {
        $this->signIn(true);
        $ids = [];
        foreach (range(1, 21) as $number) {
            $ids[] = $this->savePdf($number)->id;
        }
        $other = $this->savePdf(22);
        $data = ['scope' => 'selected', 'selection' => json_encode($ids)];
        $snapshot = $this->postJson(route('vouchers.review'), $data)->assertOk()->json('snapshot');
        $this->deleteJson(route('vouchers.destroy-selected'), $data + ['snapshot' => 'bad'])->assertUnprocessable();
        $this->assertSame(22, Voucher::count());
        $this->delete(route('vouchers.destroy-selected'), $data + ['snapshot' => $snapshot])->assertRedirect();
        $this->assertSame(21, Voucher::onlyTrashed()->count());
        $this->assertSame($other->id, Voucher::sole()->id);
    }
}
