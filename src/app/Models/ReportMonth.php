<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A month's saved page-view figures for the client report (see ReportMonths). */
class ReportMonth extends Model
{
    protected $guarded = [];

    protected function casts(): array
    {
        return ['figures' => 'array'];
    }
}
