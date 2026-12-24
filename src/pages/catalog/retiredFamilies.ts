import type { LegacyCategory } from './legacyCategories';

// Published memberships of the 12 families retired in V1. Keep bookmarks exact
// even for groups spanning multiple leaves or containing the thermometer sleeve.
export const retiredFamilies: LegacyCategory[] = [
  {"id": 3, "slug": "termometros-analogicos", "name": "Termómetros analógicos", "legacyIds": [3125, 3128, 3129, 3134, 3159, 3160, 3170, 3181, 3184, 3195, 3196, 3197, 3215, 3221, 3334, 3335, 3417, 3476, 3477, 3478, 3479, 3480, 3481, 3493, 3494, 3544, 3549, 3551, 3552, 3564, 3580, 3582, 3584, 3591, 3592, 3594, 3598, 3599, 3600, 3607, 3608, 3609, 3610, 3611, 3612, 3626, 3630, 3631, 3632, 3637, 3644, 3646, 3647, 3648, 3651, 6036]},
  {"id": 6, "slug": "termometros-digitales", "name": "Termómetros digitales", "legacyIds": [3126, 3142, 3143, 3147, 3148, 3149, 3152, 3153, 3154, 3158, 3206, 3220, 3252, 3259, 3260, 3265, 3266, 3267, 3406, 3407, 3415, 3542, 3583, 5889, 5899, 5982]},
  {"id": 13, "slug": "microscopios", "name": "Microscopios", "legacyIds": [3136, 3137, 3138, 3139, 3140, 3836, 3842]},
  {"id": 25, "slug": "dataloggers", "name": "Registradores de datos", "legacyIds": [3183, 3339, 5978]},
  {"id": 34, "slug": "telescopios", "name": "Telescopios", "legacyIds": [3877, 3878, 6048, 6258, 6261]},
  {"id": 35, "slug": "accesorios-de-telescopios", "name": "Accesorios de telescopios", "legacyIds": [3230, 3268, 3274, 3275, 3276, 3286, 3287, 3288, 3289, 3290, 3297, 3298, 3299, 3300, 3301, 3302, 3313, 3314, 3315, 3322, 3375, 3376, 3382, 3388, 3389, 3390, 3391, 3396, 3397, 3398, 3403, 3482, 3501, 3502, 3503, 3504, 3505, 3506, 3511, 3512, 3513, 3835, 3843, 3844, 3845, 3846, 3851, 3852, 3853, 3854, 3859, 3860, 3861, 3862, 3868, 3869, 3870, 3871, 3872]},
  {"id": 48, "slug": "binoculares", "name": "Binoculares y accesorios", "legacyIds": [3312, 3519, 3520, 3521, 3522, 3526, 3729, 3730, 3738, 3739, 3740, 3746, 3747, 6046]},
  {"id": 95, "slug": "accesorios-de-microscopios", "name": "Accesorios de microscopios", "legacyIds": [3285, 3809, 3810, 3811, 3812, 3818, 3819, 3820, 3821, 3822, 3826, 3827, 3828, 3833]},
  {"id": 96, "slug": "barometros-viento-y-lluvia", "name": "Barómetros, viento y lluvia", "legacyIds": [3198, 3199, 3231, 3354, 3355, 3437, 3458, 3465, 3652, 3659]},
  {"id": 97, "slug": "detectores-y-medidores-de-gases", "name": "Detectores y medidores de gases", "legacyIds": [3361, 6062]},
  {"id": 98, "slug": "estaciones-meteorologicas-y-sensores", "name": "Estaciones meteorológicas y sensores", "legacyIds": [3130, 3131, 3132, 3133, 3144, 3145, 3172, 3173, 3207, 3377, 3378, 3380, 3381, 3392, 3446, 3462, 3463, 3464, 3566, 3645, 3737]},
  {"id": 100, "slug": "monoculares-y-miras", "name": "Monoculares y miras", "legacyIds": [3244, 3311, 3834]},
];

// Only for historical ?tag= links. New scoped ?f= filters use current D1 tags.
export const legacyTagOverrides: Record<string, { include: number[]; exclude: number[] }> = {
  'analogicos': { include: [], exclude: [3134, 3181, 3215, 3221, 3417, 3476, 3480, 3481, 3493, 3494, 3544, 3549, 3551, 3552, 3564, 3584, 3594, 3598, 3631, 3632, 3646, 3647, 3648, 3651, 3128, 3129, 6036, 3170, 3609, 3610, 3611, 3612, 3626, 3630, 3637, 3125, 3159, 3160, 3184, 3195, 3478, 3479, 3197, 3599, 3600, 3607, 3608, 3334, 3335, 3477, 3644, 3591, 3592, 3580, 3582] },
  'con-luz-led': { include: [], exclude: [3175, 3214, 3527, 3662, 3664, 5967, 3208, 3277, 3278] },
  'digitales': { include: [], exclude: [3143, 3147, 3148, 3149, 3152, 3153, 3154, 3206, 3220, 3252, 3142, 3259, 3260, 3265, 3266, 3267, 3406, 3407, 3415, 5889, 5899, 3126, 3158, 3542, 3583, 5982, 6088] },
  'super-plossl': { include: [3322], exclude: [] },
};
