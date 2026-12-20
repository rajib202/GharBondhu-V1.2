import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { LanguageCode } from '../shared/types.ts';

export const LANGUAGE_STORAGE_KEY = 'gharbondhu_lang';

export const LANGUAGE_OPTIONS: Array<{ code: LanguageCode; label: string; nativeLabel: string }> = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'as', label: 'Assamese', nativeLabel: 'অসমীয়া' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
];

export type TranslationKey =
  | 'brand.tagline'
  | 'nav.services'
  | 'nav.providers'
  | 'nav.plans'
  | 'nav.howItWorks'
  | 'nav.becomeProvider'
  | 'nav.portalLogin'
  | 'nav.login'
  | 'nav.register'
  | 'nav.dashboard'
  | 'nav.backHome'
  | 'welcome.eyebrow'
  | 'welcome.subtitle'
  | 'welcome.chooseRole'
  | 'welcome.customerTitle'
  | 'welcome.customerDesc'
  | 'welcome.customerCta'
  | 'welcome.customerBrowse'
  | 'welcome.providerTitle'
  | 'welcome.providerDesc'
  | 'welcome.providerGrowthTitle'
  | 'welcome.providerGrowthBody'
  | 'welcome.providerRegisterCta'
  | 'welcome.providerLoginCta'
  | 'welcome.languageLabel'
  | 'welcome.backChoice'
  | 'hero.serving'
  | 'hero.servingDefault'
  | 'hero.headline'
  | 'hero.subtitle'
  | 'hero.searchPlaceholder'
  | 'hero.searchBtn'
  | 'hero.explore'
  | 'hero.trustCities'
  | 'hero.trustPros'
  | 'hero.trustPricing'
  | 'hero.whatsappHelp'
  | 'cities.active'
  | 'cities.requestArea'
  | 'search.popular'
  | 'search.recent'
  | 'search.clearRecent'
  | 'search.services'
  | 'search.categories'
  | 'search.providers'
  | 'search.noResults'
  | 'search.searching'
  | 'search.hint'
  | 'search.requestMissing'
  | 'location.selectCity'
  | 'location.title'
  | 'location.subtitle'
  | 'location.searchPlaceholder'
  | 'location.detectBtn'
  | 'location.detecting'
  | 'location.allAreas'
  | 'location.changeCity'
  | 'location.noCityMatch'
  | 'location.permissionSkipped'
  | 'location.unavailable'
  | 'location.nearestDetected'
  | 'pricing.fixed'
  | 'pricing.minimum'
  | 'pricing.quotation'
  | 'pricing.startingFrom'
  | 'pricing.fixedRate'
  | 'pricing.onInspection'
  | 'pricing.partsSeparateNote'
  | 'pricing.minimumNote'
  | 'pricing.quotationNote'
  | 'cat.eyebrow'
  | 'cat.title'
  | 'cat.anyPrice'
  | 'cat.under500'
  | 'cat.under1000'
  | 'cat.under2000'
  | 'cat.clearFilter'
  | 'cat.servicesCount'
  | 'services.popular'
  | 'services.availableCount'
  | 'services.cityRates'
  | 'services.selectCityRates'
  | 'services.book'
  | 'services.requestArea'
  | 'services.emptyTitle'
  | 'services.emptyDesc'
  | 'providers.eyebrow'
  | 'providers.title'
  | 'providers.changeCity'
  | 'providers.emptyTitle'
  | 'providers.emptyDesc'
  | 'providers.viewProfile'
  | 'providers.bookProvider'
  | 'providers.verified'
  | 'providers.newProvider'
  | 'providers.jobsDone'
  | 'providers.yrsExp'
  | 'providers.approvedAreas'
  | 'providers.noReviewsYet'
  | 'providers.servicesAndPricing'
  | 'providers.availability'
  | 'providers.reviews'
  | 'providers.closeProfile'
  | 'plans.eyebrow'
  | 'plans.title'
  | 'plans.subtitle'
  | 'plans.perMonth'
  | 'plans.subscribeCta'
  | 'how.eyebrow'
  | 'how.title'
  | 'how.step1Title'
  | 'how.step1Desc'
  | 'how.step2Title'
  | 'how.step2Desc'
  | 'how.step3Title'
  | 'how.step3Desc'
  | 'how.step4Title'
  | 'how.step4Desc'
  | 'reviews.title'
  | 'partnerCta.eyebrow'
  | 'partnerCta.title'
  | 'partnerCta.body'
  | 'partnerCta.registerBtn'
  | 'partnerCta.requestCityBtn'
  | 'auth.customerBadge'
  | 'auth.customerHeroTitle'
  | 'auth.customerHeroBody'
  | 'auth.signInTab'
  | 'auth.registerTab'
  | 'auth.signInTitle'
  | 'auth.registerTitle'
  | 'auth.signInSubtitle'
  | 'auth.registerSubtitle'
  | 'auth.fullName'
  | 'auth.mobileNumber'
  | 'auth.mobileRequiredNote'
  | 'auth.verifyMobile'
  | 'auth.mobileVerified'
  | 'auth.emailOptional'
  | 'auth.emailOrMobile'
  | 'auth.password'
  | 'auth.passwordHint'
  | 'auth.primaryCity'
  | 'auth.nriCheckbox'
  | 'auth.signInBtn'
  | 'auth.registerBtn'
  | 'auth.wantOfferServices'
  | 'auth.staffQuestion'
  | 'auth.otpHint'
  | 'booking.stepService'
  | 'booking.stepLocation'
  | 'booking.stepDetails'
  | 'booking.stepProvider'
  | 'booking.stepReview'
  | 'booking.stepConfirm'
  | 'booking.next'
  | 'booking.back'
  | 'booking.autoMatch'
  | 'booking.autoMatchDesc'
  | 'booking.originalCharge'
  | 'booking.confirmBtn'
  | 'booking.submitting'
  | 'booking.today'
  | 'booking.tomorrow'
  | 'booking.chooseDate'
  | 'booking.chooseSlot'
  | 'booking.chooseProperty'
  | 'booking.searchPlaceholder'
  | 'booking.trustGuarantee'
  | 'booking.allCategories'
  | 'booking.noServicesMatch'
  | 'booking.noServicesMatchDesc'
  | 'mobileNav.home'
  | 'mobileNav.bookings'
  | 'mobileNav.help'
  | 'mobileNav.profile'
  | 'cat.homeMaintenanceTitle'
  | 'cat.homeCleaningTitle'
  | 'cat.propertyCareTitle'
  | 'cat.otherServicesTitle'
  | 'cat.homeMaintenanceDesc'
  | 'cat.homeCleaningDesc'
  | 'cat.propertyCareDesc'
  | 'cat.otherServicesDesc'
  | 'services.viewDetails'
  | 'services.showAll'
  | 'services.showLess'
  | 'services.durationLabel'
  | 'services.pricingTransparencyTitle'
  | 'services.verifiedProsOffering'
  | 'services.noProsForService'
  | 'providers.nearbyLabel'
  | 'common.retry'
  | 'common.loadingCatalog'
  | 'common.catalogError'
  | 'footer.copyright';

const EN: Record<TranslationKey, string> = {
  'brand.tagline': 'Your City. Your Services. Your Trusted Partner.',
  'nav.services': 'Services',
  'nav.providers': 'Local Pros',
  'nav.plans': 'Plans',
  'nav.howItWorks': 'How It Works',
  'nav.becomeProvider': 'Become a Service Provider',
  'nav.portalLogin': 'Partner & Staff Portal',
  'nav.login': 'Login',
  'nav.register': 'Register',
  'nav.dashboard': 'Dashboard',
  'nav.backHome': 'Back to Home',
  'welcome.eyebrow': 'Trusted Home Services Across Assam',
  'welcome.subtitle': 'Choose how you would like to use GharBondhu today.',
  'welcome.chooseRole': 'Continue as',
  'welcome.customerTitle': 'I Need Services',
  'welcome.customerDesc': 'Book verified plumbers, electricians, cleaners, AC technicians, and property inspections with transparent pricing.',
  'welcome.customerCta': 'Continue as Customer',
  'welcome.customerBrowse': 'Explore marketplace first',
  'welcome.providerTitle': 'I Provide Services',
  'welcome.providerDesc': 'Receive genuine residential bookings in your city, manage your rates, and track confirmed payouts.',
  'welcome.providerGrowthTitle': 'Grow your local service business',
  'welcome.providerGrowthBody': 'Join verified technicians and property caretakers across Assam. Choose the areas you serve, keep 80% under the standard split, and receive itemized work approval before starting extras.',
  'welcome.providerRegisterCta': 'Register as Service Provider',
  'welcome.providerLoginCta': 'Open Provider Login Portal',
  'welcome.languageLabel': 'Preferred language',
  'welcome.backChoice': 'Back to choices',
  'hero.serving': 'Serving',
  'hero.servingDefault': 'Now live across Assam cities',
  'hero.headline': 'Your City. Your Services. Your Trusted Partner.',
  'hero.subtitle': 'Book verified local technicians, home cleaning, repairs, and remote property care with upfront fixed or starting prices.',
  'hero.searchPlaceholder': 'Try electric, tap repair, AC, deep cleaning, inspection...',
  'hero.searchBtn': 'Search',
  'hero.explore': 'Explore Services',
  'hero.trustCities': 'Launch Cities',
  'hero.trustPros': 'Verified Local Pros',
  'hero.trustPricing': 'Transparent Pricing',
  'hero.whatsappHelp': 'WhatsApp Help',
  'cities.active': 'Active Cities:',
  'cities.requestArea': 'Request your area',
  'search.popular': 'Popular searches',
  'search.recent': 'Recent searches',
  'search.clearRecent': 'Clear',
  'search.services': 'Matching Services',
  'search.categories': 'Categories',
  'search.providers': 'Verified Providers',
  'search.noResults': 'No matching services found in your selected area.',
  'search.searching': 'Searching catalog...',
  'search.hint': 'Use arrow keys to navigate, Enter to select',
  'search.requestMissing': 'Request this service in your area',
  'location.selectCity': 'Select City',
  'location.title': 'Select Your City & Service Area',
  'location.subtitle': 'Choose your city and neighborhood to see local rates and verified providers near you.',
  'location.searchPlaceholder': 'Search city, area, or 6-digit pincode...',
  'location.detectBtn': 'Detect Location',
  'location.detecting': 'Checking location permission...',
  'location.allAreas': 'All areas in',
  'location.changeCity': 'Change city',
  'location.noCityMatch': 'No matching launch city found.',
  'location.permissionSkipped': 'Location permission skipped. Choose your city manually below.',
  'location.unavailable': 'Location detection is unavailable on this browser. Please choose manually.',
  'location.nearestDetected': 'Nearest active city found:',
  'pricing.fixed': 'Fixed Price',
  'pricing.minimum': 'Minimum Charge',
  'pricing.quotation': 'Inspection Quote',
  'pricing.startingFrom': 'Starting from',
  'pricing.fixedRate': 'Fixed',
  'pricing.onInspection': 'On inspection quote',
  'pricing.partsSeparateNote': 'Fixed service charge agreed before booking. Replacement parts or materials are quoted separately for your approval.',
  'pricing.minimumNote': 'Minimum charge covers basic visit. Extra labour or replacement parts require an itemized estimate and your approval.',
  'pricing.quotationNote': 'Exact price is shared after on-site inspection. Nothing extra is charged without your approval.',
  'cat.eyebrow': 'Service Categories',
  'cat.title': 'Complete home care for',
  'cat.anyPrice': 'Any price',
  'cat.under500': 'Under ₹500',
  'cat.under1000': 'Under ₹1,000',
  'cat.under2000': 'Under ₹2,000',
  'cat.clearFilter': 'Clear filter',
  'cat.servicesCount': 'services',
  'services.popular': 'Popular Services',
  'services.availableCount': 'available',
  'services.cityRates': 'Showing city-specific rates for',
  'services.selectCityRates': 'Select your city above for exact local pricing and provider availability.',
  'services.book': 'Book Service',
  'services.requestArea': 'Request Area',
  'services.emptyTitle': 'No services match your current filter',
  'services.emptyDesc': 'We are expanding across Assam. Request the service you need in your neighborhood.',
  'providers.eyebrow': 'Verified Professionals',
  'providers.title': 'Recommended local pros',
  'providers.changeCity': 'Change city',
  'providers.emptyTitle': 'We are onboarding verified providers in this area.',
  'providers.emptyDesc': 'Submit a request and our team will match you or notify you as soon as a verified local pro is live.',
  'providers.viewProfile': 'View Profile',
  'providers.bookProvider': 'Book Provider',
  'providers.verified': 'Verified',
  'providers.newProvider': 'New',
  'providers.jobsDone': 'jobs done',
  'providers.yrsExp': 'yrs exp',
  'providers.approvedAreas': 'Approved areas:',
  'providers.noReviewsYet': 'No approved customer reviews yet.',
  'providers.servicesAndPricing': 'Services & Pricing',
  'providers.availability': 'Availability & Hours',
  'providers.reviews': 'Approved Customer Reviews',
  'providers.closeProfile': 'Close',
  'plans.eyebrow': 'Property Management Plans',
  'plans.title': 'Own a home or rental in another city?',
  'plans.subtitle': 'Starting monthly prices configured by GharBondhu. Subscriptions activate after manual UPI or cash payment verification.',
  'plans.perMonth': '/ month',
  'plans.subscribeCta': 'Subscribe for Your Property',
  'how.eyebrow': 'How GharBondhu Works',
  'how.title': 'Simple, transparent, city-verified',
  'how.step1Title': 'Select your city & area',
  'how.step1Desc': 'See services, local prices, and verified pros active in your neighborhood.',
  'how.step2Title': 'Describe & book easily',
  'how.step2Desc': 'Pick a slot, share optional issue notes or a photo, and choose a provider.',
  'how.step3Title': 'Approve extras upfront',
  'how.step3Desc': 'Extra work or parts require an itemized estimate and your approval first.',
  'how.step4Title': 'Verified completion & bill',
  'how.step4Desc': 'Review before/after proof photos and itemized invoices in your dashboard.',
  'reviews.title': 'Recent Approved Reviews',
  'partnerCta.eyebrow': 'Partner With GharBondhu',
  'partnerCta.title': 'Are you a skilled technician or property caretaker?',
  'partnerCta.body': 'Register once, choose your neighborhoods and rates, receive steady residential jobs, keep 80% under our standard split, and track confirmed payouts transparently.',
  'partnerCta.registerBtn': 'Become a Service Provider',
  'partnerCta.requestCityBtn': 'Request New City / Area',
  'auth.customerBadge': 'Customer Account',
  'auth.customerHeroTitle': 'Book reliable home care across Assam',
  'auth.customerHeroBody': 'Manage bookings, saved properties, itemized estimates, inspection reports, and invoices in one place.',
  'auth.signInTab': 'Sign In',
  'auth.registerTab': 'Register',
  'auth.signInTitle': 'Customer Sign In',
  'auth.registerTitle': 'Create Customer Account',
  'auth.signInSubtitle': 'Sign in with your mobile number or email and password.',
  'auth.registerSubtitle': 'Enter your name, mobile number, and city. Email is optional.',
  'auth.fullName': 'Full Name',
  'auth.mobileNumber': 'Mobile Number',
  'auth.mobileRequiredNote': 'Mandatory for booking updates',
  'auth.verifyMobile': 'Verify',
  'auth.mobileVerified': 'Verified',
  'auth.emailOptional': 'Email Address (Optional)',
  'auth.emailOrMobile': 'Mobile Number or Email',
  'auth.password': 'Password',
  'auth.passwordHint': 'At least 8 characters with a letter and number.',
  'auth.primaryCity': 'Primary City',
  'auth.nriCheckbox': 'I live outside this city (NRI or outstation property owner)',
  'auth.signInBtn': 'Sign In to My Account',
  'auth.registerBtn': 'Create Customer Account',
  'auth.wantOfferServices': 'Want to offer services?',
  'auth.staffQuestion': 'Provider, Manager or Admin?',
  'auth.otpHint': 'Confirmation code check runs in-app until an SMS gateway is configured on the server.',
  'booking.stepService': 'Service',
  'booking.stepLocation': 'Location & Slot',
  'booking.stepDetails': 'Requirement',
  'booking.stepProvider': 'Provider',
  'booking.stepReview': 'Review Price',
  'booking.stepConfirm': 'Confirm',
  'booking.next': 'Continue',
  'booking.back': 'Back',
  'booking.autoMatch': 'Auto-match best available local pro',
  'booking.autoMatchDesc': 'Our city team assigns the earliest verified provider for your service and neighborhood.',
  'booking.originalCharge': 'Original Service Charge',
  'booking.confirmBtn': 'Confirm Booking Request',
  'booking.submitting': 'Submitting...',
  'booking.today': 'Today',
  'booking.tomorrow': 'Tomorrow',
  'booking.chooseDate': 'Choose Visit Date',
  'booking.chooseSlot': 'Choose Time Window',
  'booking.chooseProperty': 'Select Property',
  'booking.searchPlaceholder': 'Search electrician, plumber, AC, cleaning...',
  'booking.trustGuarantee': 'Verified pro · Before/After proof · Completion OTP',
  'booking.allCategories': 'All',
  'booking.noServicesMatch': 'No matching services found',
  'booking.noServicesMatchDesc': 'Try a different keyword or switch city availability.',
  'mobileNav.home': 'Home',
  'mobileNav.bookings': 'Bookings',
  'mobileNav.help': 'Help',
  'mobileNav.profile': 'Profile',
  'cat.homeMaintenanceTitle': 'Home Repairs',
  'cat.homeCleaningTitle': 'Home Cleaning',
  'cat.propertyCareTitle': 'Property Care',
  'cat.otherServicesTitle': 'Other Services',
  'cat.homeMaintenanceDesc': 'Plumbing, electrical, AC & carpentry',
  'cat.homeCleaningDesc': 'Deep home, kitchen, bath & water tank',
  'cat.propertyCareDesc': 'Inspections, monthly watch & tenant checks',
  'cat.otherServicesDesc': 'Pest control, shifting & lawn care',
  'services.viewDetails': 'Details',
  'services.showAll': 'View All',
  'services.showLess': 'Show Fewer',
  'services.durationLabel': 'Estimated duration',
  'services.pricingTransparencyTitle': 'Transparent Pricing',
  'services.verifiedProsOffering': 'Verified pros in',
  'services.noProsForService': 'Our city team auto-matches the earliest verified local technician for this service.',
  'providers.nearbyLabel': 'Nearby',
  'common.retry': 'Retry',
  'common.loadingCatalog': 'Updating rates for your city...',
  'common.catalogError': 'Unable to refresh city catalog.',
  'footer.copyright': 'GharBondhu · Assam, India',
};

const AS: Record<TranslationKey, string> = {
  'brand.tagline': 'আপোনাৰ চহৰ। আপোনাৰ সেৱা। আপোনাৰ বিশ্বাসযোগ্য সঙ্গী।',
  'nav.services': 'সেৱাসমূহ',
  'nav.providers': 'স্থানীয় বিশেষজ্ঞ',
  'nav.plans': 'প্লেনসমূহ',
  'nav.howItWorks': 'কিদৰে কাম কৰে',
  'nav.becomeProvider': 'সেৱা প্ৰদানকাৰী হওক',
  'nav.portalLogin': 'পাৰ্টনাৰ আৰু ষ্টাফ প’ৰ্টেল',
  'nav.login': 'লগইন',
  'nav.register': 'পঞ্জীয়ন',
  'nav.dashboard': 'ডেশ্বব’ৰ্ড',
  'nav.backHome': 'মূল পৃষ্ঠালৈ উভতি যাওক',
  'welcome.eyebrow': 'সমগ্ৰ অসমত বিশ্বাসযোগ্য গৃহ সেৱা',
  'welcome.subtitle': 'আজি আপুনি ঘৰবন্ধু কিদৰে ব্যৱহাৰ কৰিব বিচাৰে বাছনি কৰক।',
  'welcome.chooseRole': 'আগবাঢ়ক',
  'welcome.customerTitle': 'মোক সেৱা লাগে',
  'welcome.customerDesc': 'স্বচ্ছ নিৰিখত যাচাইকৃত প্লাম্বাৰ, ইলেক্ট্ৰিচিয়ান, চাফাই, এচি মেৰামতি আৰু সম্পত্তি পৰিদৰ্শন বুক কৰক।',
  'welcome.customerCta': 'গ্ৰাহক হিচাপে আগবাঢ়ক',
  'welcome.customerBrowse': 'প্ৰথমে সেৱাসমূহ চাওক',
  'welcome.providerTitle': 'মই সেৱা প্ৰদান কৰো',
  'welcome.providerDesc': 'আপোনাৰ চহৰত প্ৰকৃত গৃহ সেৱাৰ কাম লাভ কৰক, নিৰিখ ঠিক কৰক আৰু পে’আউট ট্ৰেক কৰক।',
  'welcome.providerGrowthTitle': 'আপোনাৰ স্থানীয় সেৱা ব্যৱসায় বঢ়াওক',
  'welcome.providerGrowthBody': 'সমগ্ৰ অসমৰ যাচাইকৃত টেকনিচিয়ানসকলৰ সৈতে যোগ দিয়ক। নিজৰ এলেকা বাছনি কৰক, সাধাৰণ বিভাজনত ৮০% উপাৰ্জন ৰাখক আৰু অতিৰিক্ত কামৰ বাবে গ্ৰাহকৰ অনুমোদন লৈ কাম আৰম্ভ কৰক।',
  'welcome.providerRegisterCta': 'সেৱা প্ৰদানকাৰী হিচাপে পঞ্জীয়ন কৰক',
  'welcome.providerLoginCta': 'প্ৰদানকাৰী লগইন প’ৰ্টেল খোলক',
  'welcome.languageLabel': 'পছন্দৰ ভাষা',
  'welcome.backChoice': 'বাছনিলৈ উভতি যাওক',
  'hero.serving': 'সেৱা উপলব্ধ:',
  'hero.servingDefault': 'এতিয়া অসমৰ চহৰসমূহত উপলব্ধ',
  'hero.headline': 'আপোনাৰ চহৰ। আপোনাৰ সেৱা। আপোনাৰ বিশ্বাসযোগ্য সঙ্গী।',
  'hero.subtitle': 'নির্ধাৰিত বা ন্যূনতম নিৰিখত যাচাইকৃত স্থানীয় টেকনিচিয়ান, ঘৰ চাফাই, মেৰামতি আৰু সম্পত্তিৰ যত্ন বুক কৰক।',
  'hero.searchPlaceholder': 'ইলেক্ট্ৰিক, টেপ মেৰামতি, এচি, চাফাই বা পৰিদৰ্শন বিচাৰক...',
  'hero.searchBtn': 'বিচাৰক',
  'hero.explore': 'সেৱাসমূহ চাওক',
  'hero.trustCities': 'প্ৰধান চহৰ',
  'hero.trustPros': 'যাচাইকৃত বিশেষজ্ঞ',
  'hero.trustPricing': 'স্বচ্ছ নিৰিখ',
  'hero.whatsappHelp': 'হোৱাটছএপ সহায়',
  'cities.active': 'সক্ৰিয় চহৰসমূহ:',
  'cities.requestArea': 'আপোনাৰ এলেকা অনুৰোধ কৰক',
  'search.popular': 'জনপ্ৰিয় অনুসন্ধান',
  'search.recent': 'শেহতীয়া অনুসন্ধান',
  'search.clearRecent': 'মচক',
  'search.services': 'মিল থকা সেৱাসমূহ',
  'search.categories': 'শ্ৰেণীসমূহ',
  'search.providers': 'যাচাইকৃত প্ৰদানকাৰী',
  'search.noResults': 'আপোনাৰ বাছনি কৰা এলেকাত মিল থকা সেৱা পোৱা নগ’ল।',
  'search.searching': 'বিচাৰি থকা হৈছে...',
  'search.hint': 'কাঁড় কী ব্যৱহাৰ কৰি বাছনি কৰক, Enter টিপক',
  'search.requestMissing': 'আপোনাৰ এলেকাত এই সেৱাৰ অনুৰোধ কৰক',
  'location.selectCity': 'চহৰ বাছনি কৰক',
  'location.title': 'আপোনাৰ চহৰ আৰু সেৱা এলেকা বাছনি কৰক',
  'location.subtitle': 'আপোনাৰ কাষৰ স্থানীয় নিৰিখ আৰু যাচাইকৃত প্ৰদানকাৰী চাবলৈ চহৰ আৰু এলেকা বাছনি কৰক।',
  'location.searchPlaceholder': 'চহৰ, এলেকা বা ৬ অংকৰ পিনক’ড বিচাৰক...',
  'location.detectBtn': 'স্থান চিনাক্ত কৰক',
  'location.detecting': 'স্থান অনুমতি পৰীক্ষা কৰা হৈছে...',
  'location.allAreas': 'সকলো এলেকা:',
  'location.changeCity': 'চহৰ সলনি কৰক',
  'location.noCityMatch': 'কোনো মিল থকা চহৰ পোৱা নগ’ল।',
  'location.permissionSkipped': 'অনুমতি বাদ দিয়া হ’ল। তলত হাতেৰে চহৰ বাছনি কৰক।',
  'location.unavailable': 'এই ব্ৰাউজাৰত স্থান চিনাক্তকৰণ উপলব্ধ নহয়। হাতেৰে বাছনি কৰক।',
  'location.nearestDetected': 'নিকটতম সক্ৰিয় চহৰ:',
  'pricing.fixed': 'নির্ধাৰিত নিৰিখ',
  'pricing.minimum': 'ন্যূনতম মাচুল',
  'pricing.quotation': 'পৰিদৰ্শন অনুমান',
  'pricing.startingFrom': 'আৰম্ভণি',
  'pricing.fixedRate': 'নির্ধাৰিত',
  'pricing.onInspection': 'পৰিদৰ্শনৰ পিছত নিৰিখ',
  'pricing.partsSeparateNote': 'বুকিঙৰ আগতে নির্ধাৰিত সেৱা মাচুল ঠিক কৰা হয়। যন্ত্ৰাংশ বা সামগ্ৰীৰ খৰচ আপোনাৰ অনুমোদনৰ পিছতহে যোগ হ’ব।',
  'pricing.minimumNote': 'ন্যূনতম মাচুলত সাধাৰণ ভিজিট অন্তৰ্ভুক্ত। অতিৰিক্ত কাম বা যন্ত্ৰাংশৰ বাবে আপোনাৰ আগতীয়া অনুমোদন বাধ্যতামূলক।',
  'pricing.quotationNote': 'স্থানত পৰিদৰ্শনৰ পিছত সঠিক নিৰিখ জনোৱা হ’ব। অনুমোদন অবিহনে অতিৰিক্ত খৰচ নহয়।',
  'cat.eyebrow': 'সেৱাৰ শ্ৰেণীসমূহ',
  'cat.title': 'সম্পূৰ্ণ গৃহ যত্ন:',
  'cat.anyPrice': 'যিকোনো নিৰিখ',
  'cat.under500': '₹৫০০ ৰ তলত',
  'cat.under1000': '₹১,০০০ ৰ তলত',
  'cat.under2000': '₹২,০০০ ৰ তলত',
  'cat.clearFilter': 'ফিল্টাৰ আঁতৰাওক',
  'cat.servicesCount': 'টা সেৱা',
  'services.popular': 'জনপ্ৰিয় সেৱাসমূহ',
  'services.availableCount': 'উপলব্ধ',
  'services.cityRates': 'স্থানীয় নিৰিখ দেখুওৱা হৈছে:',
  'services.selectCityRates': 'সঠিক স্থানীয় নিৰিখ চাবলৈ ওপৰত আপোনাৰ চহৰ বাছনি কৰক।',
  'services.book': 'বুক কৰক',
  'services.requestArea': 'এলেকা অনুৰোধ',
  'services.emptyTitle': 'বৰ্তমান ফিল্টাৰত কোনো সেৱা নাই',
  'services.emptyDesc': 'আমি অসমত দ্ৰুতভাৱে সেৱা বঢ়াই আছো। আপোনাৰ এলেকাৰ বাবে অনুৰোধ পঠিয়াওক।',
  'providers.eyebrow': 'যাচাইকৃত বিশেষজ্ঞ',
  'providers.title': 'পৰামৰ্শিত স্থানীয় বিশেষজ্ঞ',
  'providers.changeCity': 'চহৰ সলনি কৰক',
  'providers.emptyTitle': 'এই এলেকাত আমি যাচাইকৃত প্ৰদানকাৰী সংযোজন কৰি আছো।',
  'providers.emptyDesc': 'অনুৰোধ পঠিয়াওক, স্থানীয় বিশেষজ্ঞ উপলব্ধ হ’লেই আমি আপোনাক জনাম।',
  'providers.viewProfile': 'প্ৰ’ফাইল চাওক',
  'providers.bookProvider': 'বুক কৰক',
  'providers.verified': 'যাচাইকৃত',
  'providers.newProvider': 'নতুন',
  'providers.jobsDone': 'টা কাম সম্পূৰ্ণ',
  'providers.yrsExp': 'বছৰ অভিজ্ঞতা',
  'providers.approvedAreas': 'অনুমোদিত এলেকা:',
  'providers.noReviewsYet': 'এতিয়ালৈকে কোনো অনুমোদিত মতামত নাই।',
  'providers.servicesAndPricing': 'সেৱা আৰু নিৰিখ',
  'providers.availability': 'উপলব্ধতা আৰু সময়',
  'providers.reviews': 'অনুমোদিত গ্ৰাহক মতামত',
  'providers.closeProfile': 'বন্ধ কৰক',
  'plans.eyebrow': 'সম্পত্তি ব্যৱস্থাপনা প্লেন',
  'plans.title': 'অন্য চহৰত আপোনাৰ ঘৰ বা ভাড়াঘৰ আছেনে?',
  'plans.subtitle': 'ঘৰবন্ধুৱে নিৰ্ধাৰণ কৰা আৰম্ভণি মাহিলী নিৰিখ। ইউপিআই বা নগদ ধন যাচাইকৰণৰ পিছত চাবস্ক্ৰিপশ্বন সক্ৰিয় হয়।',
  'plans.perMonth': '/ মাহ',
  'plans.subscribeCta': 'আপোনাৰ সম্পত্তিৰ বাবে প্লেন লওক',
  'how.eyebrow': 'ঘৰবন্ধুৱে কিদৰে কাম কৰে',
  'how.title': 'সহজ, স্বচ্ছ আৰু চহৰ-যাচাইকৃত',
  'how.step1Title': 'চহৰ আৰু এলেকা বাছনি কৰক',
  'how.step1Desc': 'আপোনাৰ এলেকাত উপলব্ধ সেৱা, নিৰিখ আৰু যাচাইকৃত বিশেষজ্ঞ চাওক।',
  'how.step2Title': 'সহজে বিৱৰণ দি বুক কৰক',
  'how.step2Desc': 'সময় বাছনি কৰক, সমস্যাৰ বিৱৰণ বা ফটো যোগ কৰক আৰু প্ৰদানকাৰী বাছনি কৰক।',
  'how.step3Title': 'অতিৰিক্ত খৰচৰ আগতীয়া অনুমোদন',
  'how.step3Desc': 'যিকোনো অতিৰিক্ত কাম বা যন্ত্ৰাংশৰ বাবে আগতে লিখিত অনুমোদন লোৱা হয়।',
  'how.step4Title': 'যাচাইকৃত সমাপ্তি আৰু বিল',
  'how.step4Desc': 'ডেশ্বব’ৰ্ডত আগৰ/পিছৰ ফটো আৰু বিশদ ইনভইচ চাওক।',
  'reviews.title': 'শেহতীয়া অনুমোদিত মতামত',
  'partnerCta.eyebrow': 'ঘৰবন্ধুৰ সৈতে অংশীদাৰ হওক',
  'partnerCta.title': 'আপুনি দক্ষ টেকনিচিয়ান বা সম্পত্তি তত্ত্বাৱধায়ক নেকি?',
  'partnerCta.body': 'এবাৰ পঞ্জীয়ন কৰক, নিজৰ এলেকা আৰু নিৰিখ ঠিক কৰক, নিয়মিত কাম লাভ কৰক আৰু স্বচ্ছ পে’আউট ট্ৰেক কৰক।',
  'partnerCta.registerBtn': 'সেৱা প্ৰদানকাৰী হওক',
  'partnerCta.requestCityBtn': 'নতুন চহৰ / এলেকা অনুৰোধ',
  'auth.customerBadge': 'গ্ৰাহক একাউণ্ট',
  'auth.customerHeroTitle': 'সমগ্ৰ অসমত বিশ্বাসযোগ্য গৃহ সেৱা বুক কৰক',
  'auth.customerHeroBody': 'এটা একাউণ্টৰ পৰাই বুকিং, সম্পত্তি, অনুমান, পৰিদৰ্শন প্ৰতিবেদন আৰু ইনভইচ পৰিচালনা কৰক।',
  'auth.signInTab': 'লগইন',
  'auth.registerTab': 'পঞ্জীয়ন',
  'auth.signInTitle': 'গ্ৰাহক লগইন',
  'auth.registerTitle': 'গ্ৰাহক একাউণ্ট খোলক',
  'auth.signInSubtitle': 'আপোনাৰ মোবাইল নম্বৰ বা ইমেইল আৰু পাছৱৰ্ডেৰে লগইন কৰক।',
  'auth.registerSubtitle': 'নাম, মোবাইল নম্বৰ আৰু চহৰ দিয়ক। ইমেইল ঐচ্ছিক।',
  'auth.fullName': 'সম্পূৰ্ণ নাম',
  'auth.mobileNumber': 'মোবাইল নম্বৰ',
  'auth.mobileRequiredNote': 'বুকিং আপডেটৰ বাবে বাধ্যতামূলক',
  'auth.verifyMobile': 'যাচাই কৰক',
  'auth.mobileVerified': 'যাচাইকৃত',
  'auth.emailOptional': 'ইমেইল ঠিকনা (ঐচ্ছিক)',
  'auth.emailOrMobile': 'মোবাইল নম্বৰ বা ইমেইল',
  'auth.password': 'পাছৱৰ্ড',
  'auth.passwordHint': 'কমপক্ষে ৮টা আখৰ (আখৰ আৰু সংখ্যা সহ)।',
  'auth.primaryCity': 'প্ৰধান চহৰ',
  'auth.nriCheckbox': 'মই এই চহৰৰ বাহিৰত থাকো (এনআৰআই / বহিঃচহৰৰ মালিক)',
  'auth.signInBtn': 'লগইন কৰক',
  'auth.registerBtn': 'একাউণ্ট খোলক',
  'auth.wantOfferServices': 'সেৱা আগবঢ়াব বিচাৰে নেকি?',
  'auth.staffQuestion': 'প্ৰদানকাৰী, মেনেজাৰ বা এডমিন?',
  'auth.otpHint': 'এছএমএছ গেটৱে সংযোগ নোহোৱালৈকে নিশ্চিতকৰণ ক’ড এপৰ ভিতৰতে পৰীক্ষা কৰা হয়।',
  'booking.stepService': 'সেৱা',
  'booking.stepLocation': 'স্থান আৰু সময়',
  'booking.stepDetails': 'বিৱৰণ',
  'booking.stepProvider': 'প্ৰদানকাৰী',
  'booking.stepReview': 'নিৰিখ চাওক',
  'booking.stepConfirm': 'নিশ্চিত কৰক',
  'booking.next': 'আগবাঢ়ক',
  'booking.back': 'পিছলৈ',
  'booking.autoMatch': 'উপলব্ধ শ্ৰেষ্ঠ বিশেষজ্ঞ স্বয়ংক্ৰিয়ভাৱে বাছক',
  'booking.autoMatchDesc': 'আমাৰ চহৰৰ দলে আপোনাৰ এলেকাৰ বাবে উপযুক্ত যাচাইকৃত প্ৰদানকাৰী নিযুক্ত কৰিব।',
  'booking.originalCharge': 'মূল সেৱা মাচুল',
  'booking.confirmBtn': 'বুকিং নিশ্চিত কৰক',
  'booking.submitting': 'দাখিল হৈ আছে...',
  'booking.today': 'আজি',
  'booking.tomorrow': 'কাইলৈ',
  'booking.chooseDate': 'তাৰিখ বাছনি কৰক',
  'booking.chooseSlot': 'সময় বাছনি কৰক',
  'booking.chooseProperty': 'সম্পত্তি বাছনি কৰক',
  'booking.searchPlaceholder': 'ইলেক্ট্ৰিচিয়ান, প্লাম্বাৰ, এচি, চাফাই বিচাৰক...',
  'booking.trustGuarantee': 'যাচাইকৃত বিশেষজ্ঞ · ফটো প্ৰমাণ · সম্পূৰ্ণকৰণ অ’টিপি',
  'booking.allCategories': 'সকলো',
  'booking.noServicesMatch': 'কোনো মিল থকা সেৱা পোৱা নগ’ল',
  'booking.noServicesMatchDesc': 'বেলেগ শব্দেৰে বিচাৰক বা চহৰ পৰীক্ষা কৰক।',
  'mobileNav.home': 'মূল',
  'mobileNav.bookings': 'বুকিং',
  'mobileNav.help': 'সহায়',
  'mobileNav.profile': 'প্ৰ’ফাইল',
  'cat.homeMaintenanceTitle': 'ঘৰ মেৰামতি',
  'cat.homeCleaningTitle': 'ঘৰ চাফাই',
  'cat.propertyCareTitle': 'সম্পত্তিৰ যত্ন',
  'cat.otherServicesTitle': 'অন্যান্য সেৱা',
  'cat.homeMaintenanceDesc': 'প্লাম্বিং, ইলেক্ট্ৰিক, এচি আৰু কাঠমিস্ত্ৰী',
  'cat.homeCleaningDesc': 'ঘৰ, পাকঘৰ, বাথৰূম আৰু পানী টেংক চাফাই',
  'cat.propertyCareDesc': 'পৰিদৰ্শন, মাহিলী নিৰীক্ষণ আৰু ভাড়াতীয়া যাচাই',
  'cat.otherServicesDesc': 'কীট-পতংগ নিয়ন্ত্ৰণ, স্থানান্তৰ আৰু বাগিচা',
  'services.viewDetails': 'বিৱৰণ',
  'services.showAll': 'সকলো চাওক',
  'services.showLess': 'কমকৈ চাওক',
  'services.durationLabel': 'আনুমানিক সময়',
  'services.pricingTransparencyTitle': 'স্বচ্ছ নিৰিখ নীতি',
  'services.verifiedProsOffering': 'যাচাইকৃত বিশেষজ্ঞ:',
  'services.noProsForService': 'আমাৰ চহৰৰ দলে এই সেৱাৰ বাবে নিকটতম যাচাইকৃত বিশেষজ্ঞ নিযুক্ত কৰিব।',
  'providers.nearbyLabel': 'কাষৰীয়া',
  'common.retry': 'পুনৰ চেষ্টা কৰক',
  'common.loadingCatalog': 'আপোনাৰ চহৰৰ নিৰিখ আপডেট হৈছে...',
  'common.catalogError': 'চহৰৰ তালিকা লোড কৰিব পৰা নগ’ল।',
  'footer.copyright': 'ঘৰবন্ধু · অসম, ভাৰত',
};

const HI: Record<TranslationKey, string> = {
  'brand.tagline': 'आपका शहर। आपकी सेवाएं। आपका विश्वसनीय साथी।',
  'nav.services': 'सेवाएं',
  'nav.providers': 'स्थानीय विशेषज्ञ',
  'nav.plans': 'प्लान',
  'nav.howItWorks': 'कैसे काम करता है',
  'nav.becomeProvider': 'सेवा प्रदाता बनें',
  'nav.portalLogin': 'पार्टनर व स्टाफ पोर्टल',
  'nav.login': 'लॉगिन',
  'nav.register': 'पंजीकरण',
  'nav.dashboard': 'डैशबोर्ड',
  'nav.backHome': 'होम पर लौटें',
  'welcome.eyebrow': 'पूरे असम में भरोसेमंद घरेलू सेवाएं',
  'welcome.subtitle': 'चुनें कि आप आज घरबंधु का उपयोग कैसे करना चाहते हैं।',
  'welcome.chooseRole': 'आगे बढ़ें',
  'welcome.customerTitle': 'मुझे सेवा चाहिए',
  'welcome.customerDesc': 'पारदर्शी दामों पर सत्यापित प्लंबर, इलेक्ट्रीशियन, सफाई, एसी टेक्नीशियन और प्रॉपर्टी निरीक्षण बुक करें।',
  'welcome.customerCta': 'ग्राहक के रूप में आगे बढ़ें',
  'welcome.customerBrowse': 'पहले सेवाएं देखें',
  'welcome.providerTitle': 'मैं सेवा देता हूँ',
  'welcome.providerDesc': 'अपने शहर में वास्तविक घरेलू बुकिंग पाएं, दरें तय करें और भुगतान ट्रैक करें।',
  'welcome.providerGrowthTitle': 'अपना स्थानीय सेवा व्यवसाय बढ़ाएं',
  'welcome.providerGrowthBody': 'असम के सत्यापित टेक्नीशियनों से जुड़ें। अपने क्षेत्र चुनें, मानक विभाजन में 80% कमाई रखें और अतिरिक्त काम से पहले ग्राहक की स्वीकृति पाएं।',
  'welcome.providerRegisterCta': 'सेवा प्रदाता के रूप में जुड़ें',
  'welcome.providerLoginCta': 'प्रदाता लॉगिन पोर्टल खोलें',
  'welcome.languageLabel': 'पसंदीदा भाषा',
  'welcome.backChoice': 'विकल्पों पर लौटें',
  'hero.serving': 'सेवा उपलब्ध:',
  'hero.servingDefault': 'अब असम के शहरों में सक्रिय',
  'hero.headline': 'आपका शहर। आपकी सेवाएं। आपका विश्वसनीय साथी।',
  'hero.subtitle': 'तय या शुरुआती दामों पर सत्यापित स्थानीय टेक्नीशियन, सफाई, मरम्मत और प्रॉपर्टी देखभाल बुक करें।',
  'hero.searchPlaceholder': 'इलेक्ट्रिक, नल मरम्मत, एसी, सफाई या निरीक्षण खोजें...',
  'hero.searchBtn': 'खोजें',
  'hero.explore': 'सेवाएं देखें',
  'hero.trustCities': 'प्रमुख शहर',
  'hero.trustPros': 'सत्यापित विशेषज्ञ',
  'hero.trustPricing': 'पारदर्शी दाम',
  'hero.whatsappHelp': 'व्हाट्सएप सहायता',
  'cities.active': 'सक्रिय शहर:',
  'cities.requestArea': 'अपने क्षेत्र का अनुरोध करें',
  'search.popular': 'लोकप्रिय खोज',
  'search.recent': 'हालिया खोज',
  'search.clearRecent': 'साफ़ करें',
  'search.services': 'मिलती-जुलती सेवाएं',
  'search.categories': 'श्रेणियां',
  'search.providers': 'सत्यापित प्रदाता',
  'search.noResults': 'आपके चुने हुए क्षेत्र में कोई सेवा नहीं मिली।',
  'search.searching': 'खोजा जा रहा है...',
  'search.hint': 'तीर कुंजी से चुनें, Enter दबाएं',
  'search.requestMissing': 'अपने क्षेत्र में इस सेवा का अनुरोध करें',
  'location.selectCity': 'शहर चुनें',
  'location.title': 'अपना शहर और सेवा क्षेत्र चुनें',
  'location.subtitle': 'अपने पास की स्थानीय दरें और सत्यापित प्रदाता देखने के लिए शहर और क्षेत्र चुनें।',
  'location.searchPlaceholder': 'शहर, क्षेत्र या 6 अंकों का पिनकोड खोजें...',
  'location.detectBtn': 'लोकेशन पहचानें',
  'location.detecting': 'लोकेशन अनुमति जांची जा रही है...',
  'location.allAreas': 'सभी क्षेत्र:',
  'location.changeCity': 'शहर बदलें',
  'location.noCityMatch': 'कोई मिलता-जुलता शहर नहीं मिला।',
  'location.permissionSkipped': 'अनुमति नहीं दी गई। नीचे मैन्युअल रूप से शहर चुनें।',
  'location.unavailable': 'इस ब्राउज़र में लोकेशन सुविधा उपलब्ध नहीं है। कृपया शहर चुनें।',
  'location.nearestDetected': 'निकटतम सक्रिय शहर:',
  'pricing.fixed': 'तय शुल्क',
  'pricing.minimum': 'न्यूनतम शुल्क',
  'pricing.quotation': 'निरीक्षण कोटेशन',
  'pricing.startingFrom': 'शुरुआत',
  'pricing.fixedRate': 'तय',
  'pricing.onInspection': 'निरीक्षण के बाद शुल्क',
  'pricing.partsSeparateNote': 'बुकिंग से पहले तय सेवा शुल्क। पार्ट्स या सामग्री का खर्च आपकी स्वीकृति के बाद अलग से जुड़ेगा।',
  'pricing.minimumNote': 'न्यूनतम शुल्क में बुनियादी विज़िट शामिल है। अतिरिक्त काम या पार्ट्स के लिए पहले आपकी मंजूरी जरूरी है।',
  'pricing.quotationNote': 'स्थल निरीक्षण के बाद सही कीमत बताई जाएगी। बिना मंजूरी कोई अतिरिक्त शुल्क नहीं।',
  'cat.eyebrow': 'सेवा श्रेणियां',
  'cat.title': 'संपूर्ण घरेलू देखभाल:',
  'cat.anyPrice': 'कोई भी कीमत',
  'cat.under500': '₹500 से कम',
  'cat.under1000': '₹1,000 से कम',
  'cat.under2000': '₹2,000 से कम',
  'cat.clearFilter': 'फ़िल्टर हटाएं',
  'cat.servicesCount': 'सेवाएं',
  'services.popular': 'लोकप्रिय सेवाएं',
  'services.availableCount': 'उपलब्ध',
  'services.cityRates': 'स्थानीय दरें दिखा रहा है:',
  'services.selectCityRates': 'सटीक स्थानीय दरों के लिए ऊपर अपना शहर चुनें।',
  'services.book': 'बुक करें',
  'services.requestArea': 'क्षेत्र अनुरोध',
  'services.emptyTitle': 'इस फ़िल्टर में कोई सेवा नहीं है',
  'services.emptyDesc': 'हम असम में तेज़ी से विस्तार कर रहे हैं। अपने क्षेत्र के लिए अनुरोध भेजें।',
  'providers.eyebrow': 'सत्यापित विशेषज्ञ',
  'providers.title': 'अनुशंसित स्थानीय विशेषज्ञ',
  'providers.changeCity': 'शहर बदलें',
  'providers.emptyTitle': 'इस क्षेत्र में हम सत्यापित प्रदाता जोड़ रहे हैं।',
  'providers.emptyDesc': 'अनुरोध भेजें और स्थानीय विशेषज्ञ उपलब्ध होते ही हम आपको सूचित करेंगे।',
  'providers.viewProfile': 'प्रोफ़ाइल देखें',
  'providers.bookProvider': 'बुक करें',
  'providers.verified': 'सत्यापित',
  'providers.newProvider': 'नया',
  'providers.jobsDone': 'काम पूरे',
  'providers.yrsExp': 'वर्ष अनुभव',
  'providers.approvedAreas': 'स्वीकृत क्षेत्र:',
  'providers.noReviewsYet': 'अभी तक कोई स्वीकृत ग्राहक समीक्षा नहीं है।',
  'providers.servicesAndPricing': 'सेवाएं और शुल्क',
  'providers.availability': 'उपलब्धता और समय',
  'providers.reviews': 'स्वीकृत ग्राहक समीक्षाएं',
  'providers.closeProfile': 'बंद करें',
  'plans.eyebrow': 'प्रॉपर्टी प्रबंधन प्लान',
  'plans.title': 'क्या आपका घर या किराये की संपत्ति दूसरे शहर में है?',
  'plans.subtitle': 'घरबंधु द्वारा तय शुरुआती मासिक शुल्क। यूपीआई या नकद सत्यापन के बाद प्लान सक्रिय होगा।',
  'plans.perMonth': '/ माह',
  'plans.subscribeCta': 'अपनी संपत्ति के लिए प्लान लें',
  'how.eyebrow': 'घरबंधु कैसे काम करता है',
  'how.title': 'सरल, पारदर्शी और शहर-सत्यापित',
  'how.step1Title': 'शहर और क्षेत्र चुनें',
  'how.step1Desc': 'अपने इलाके में उपलब्ध सेवाएं, स्थानीय दरें और सत्यापित प्रदाता देखें।',
  'how.step2Title': 'विवरण दें और बुक करें',
  'how.step2Desc': 'समय चुनें, समस्या का विवरण या फोटो जोड़ें और प्रदाता चुनें।',
  'how.step3Title': 'अतिरिक्त काम की पूर्व स्वीकृति',
  'how.step3Desc': 'अतिरिक्त काम या पार्ट्स से पहले लिखित अनुमान और आपकी मंजूरी ली जाती है।',
  'how.step4Title': 'सत्यापित कार्य और बिल',
  'how.step4Desc': 'डैशबोर्ड में पहले/बाद की फोटो और विस्तृत इनवॉइस देखें।',
  'reviews.title': 'हाल की स्वीकृत समीक्षाएं',
  'partnerCta.eyebrow': 'घरबंधु के साथ जुड़ें',
  'partnerCta.title': 'क्या आप कुशल टेक्नीशियन या प्रॉपर्टी केयरटेकर हैं?',
  'partnerCta.body': 'एक बार पंजीकरण करें, अपने क्षेत्र और दरें चुनें, नियमित काम पाएं और पारदर्शी भुगतान ट्रैक करें।',
  'partnerCta.registerBtn': 'सेवा प्रदाता बनें',
  'partnerCta.requestCityBtn': 'नया शहर / क्षेत्र अनुरोध',
  'auth.customerBadge': 'ग्राहक खाता',
  'auth.customerHeroTitle': 'पूरे असम में भरोसेमंद घरेलू सेवाएं बुक करें',
  'auth.customerHeroBody': 'एक ही खाते से बुकिंग, संपत्तियां, अनुमान, निरीक्षण रिपोर्ट और बिल संभालें।',
  'auth.signInTab': 'लॉगिन',
  'auth.registerTab': 'पंजीकरण',
  'auth.signInTitle': 'ग्राहक लॉगिन',
  'auth.registerTitle': 'ग्राहक खाता बनाएं',
  'auth.signInSubtitle': 'अपने मोबाइल नंबर या ईमेल और पासवर्ड से लॉगिन करें।',
  'auth.registerSubtitle': 'नाम, मोबाइल नंबर और शहर दर्ज करें। ईमेल वैकल्पिक है।',
  'auth.fullName': 'पूरा नाम',
  'auth.mobileNumber': 'मोबाइल नंबर',
  'auth.mobileRequiredNote': 'बुकिंग अपडेट के लिए अनिवार्य',
  'auth.verifyMobile': 'सत्यापित करें',
  'auth.mobileVerified': 'सत्यापित',
  'auth.emailOptional': 'ईमेल पता (वैकल्पिक)',
  'auth.emailOrMobile': 'मोबाइल नंबर या ईमेल',
  'auth.password': 'पासवर्ड',
  'auth.passwordHint': 'कम से कम 8 अक्षर (अक्षर और अंक सहित)।',
  'auth.primaryCity': 'मुख्य शहर',
  'auth.nriCheckbox': 'मैं इस शहर से बाहर रहता/रहती हूँ (NRI / अन्य शहर मालिक)',
  'auth.signInBtn': 'लॉगिन करें',
  'auth.registerBtn': 'खाता बनाएं',
  'auth.wantOfferServices': 'सेवा देना चाहते हैं?',
  'auth.staffQuestion': 'प्रदाता, मैनेजर या एडमिन?',
  'auth.otpHint': 'सर्वर पर SMS गेटवे जुड़ने तक सत्यापन कोड ऐप के भीतर जांचा जाता है।',
  'booking.stepService': 'सेवा',
  'booking.stepLocation': 'स्थान व समय',
  'booking.stepDetails': 'विवरण',
  'booking.stepProvider': 'प्रदाता',
  'booking.stepReview': 'कीमत समीक्षा',
  'booking.stepConfirm': 'पुष्टि करें',
  'booking.next': 'आगे बढ़ें',
  'booking.back': 'पीछे',
  'booking.autoMatch': 'सर्वोत्तम उपलब्ध प्रदाता स्वतः चुनें',
  'booking.autoMatchDesc': 'हमारी टीम आपके क्षेत्र के लिए उपयुक्त सत्यापित प्रदाता नियुक्त करेगी।',
  'booking.originalCharge': 'मूल सेवा शुल्क',
  'booking.confirmBtn': 'बुकिंग की पुष्टि करें',
  'booking.submitting': 'जमा किया जा रहा है...',
  'booking.today': 'आज',
  'booking.tomorrow': 'कल',
  'booking.chooseDate': 'तारीख चुनें',
  'booking.chooseSlot': 'समय चुनें',
  'booking.chooseProperty': 'प्रॉपर्टी चुनें',
  'booking.searchPlaceholder': 'इलेक्ट्रीशियन, प्लंबर, एसी, सफाई खोजें...',
  'booking.trustGuarantee': 'सत्यापित विशेषज्ञ · फोटो प्रमाण · कंप्लीशन OTP',
  'booking.allCategories': 'सभी',
  'booking.noServicesMatch': 'कोई मेल खाती सेवा नहीं मिली',
  'booking.noServicesMatchDesc': 'कोई अन्य शब्द खोजें या शहर बदलें।',
  'mobileNav.home': 'होम',
  'mobileNav.bookings': 'बुकिंग',
  'mobileNav.help': 'मदद',
  'mobileNav.profile': 'प्रोफ़ाइल',
  'cat.homeMaintenanceTitle': 'घरेलू मरम्मत',
  'cat.homeCleaningTitle': 'होम क्लीनिंग',
  'cat.propertyCareTitle': 'प्रॉपर्टी देखभाल',
  'cat.otherServicesTitle': 'अन्य सेवाएं',
  'cat.homeMaintenanceDesc': 'प्लंबिंग, इलेक्ट्रिकल, एसी और बढ़ईगीरी',
  'cat.homeCleaningDesc': 'डीप होम, किचन, बाथरूम व पानी टैंक सफाई',
  'cat.propertyCareDesc': 'निरीक्षण, मासिक देखभाल व किरायेदार जांच',
  'cat.otherServicesDesc': 'पेस्ट कंट्रोल, शिफ्टिंग व गार्डन केयर',
  'services.viewDetails': 'विवरण',
  'services.showAll': 'सभी देखें',
  'services.showLess': 'कम देखें',
  'services.durationLabel': 'अनुमानित समय',
  'services.pricingTransparencyTitle': 'पारदर्शी मूल्य नीति',
  'services.verifiedProsOffering': 'सत्यापित विशेषज्ञ:',
  'services.noProsForService': 'हमारी टीम इस सेवा के लिए उपलब्ध सत्यापित विशेषज्ञ स्वतः नियुक्त करेगी।',
  'providers.nearbyLabel': 'पास में',
  'common.retry': 'पुनः प्रयास करें',
  'common.loadingCatalog': 'आपके शहर की दरें लोड हो रही हैं...',
  'common.catalogError': 'शहर की सेवा सूची लोड नहीं हो सकी।',
  'footer.copyright': 'घरबंधु · असम, भारत',
};

export const DICTIONARIES: Record<LanguageCode, Record<TranslationKey, string>> = { en: EN, as: AS, hi: HI };

interface I18nContextValue {
  lang: LanguageCode;
  setLang: (lang: LanguageCode) => void;
  t: (key: TranslationKey) => string;
  formatPricingShort: (type: 'fixed' | 'minimum' | 'quotation') => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key) => EN[key] ?? key,
  formatPricingShort: (type) =>
    type === 'fixed' ? EN['pricing.fixed'] : type === 'minimum' ? EN['pricing.minimum'] : EN['pricing.quotation'],
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (saved === 'en' || saved === 'as' || saved === 'hi') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'en';
  });

  const setLang = useCallback((next: LanguageCode) => {
    setLangState(next);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback((key: TranslationKey) => DICTIONARIES[lang]?.[key] ?? EN[key] ?? key, [lang]);

  const formatPricingShort = useCallback(
    (type: 'fixed' | 'minimum' | 'quotation') =>
      type === 'fixed' ? t('pricing.fixed') : type === 'minimum' ? t('pricing.minimum') : t('pricing.quotation'),
    [t]
  );

  const value = useMemo(() => ({ lang, setLang, t, formatPricingShort }), [lang, setLang, t, formatPricingShort]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export const LanguageSwitcher: React.FC<{
  compact?: boolean;
  tone?: 'light' | 'dark';
}> = ({ compact = false, tone = 'light' }) => {
  const { lang, setLang, t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t('welcome.languageLabel')}
      className={`inline-flex items-center rounded-lg border p-0.5 shrink-0 ${
        tone === 'dark' ? 'border-white/20 bg-white/10' : 'border-slate-200 bg-slate-100'
      }`}
    >
      {LANGUAGE_OPTIONS.map((opt) => {
        const active = lang === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => setLang(opt.code)}
            className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              active
                ? tone === 'dark'
                  ? 'bg-white text-[#0F2342]'
                  : 'bg-white text-[#0F2342] shadow-sm'
                : tone === 'dark'
                  ? 'text-slate-200 hover:text-white'
                  : 'text-slate-600 hover:text-[#0F2342]'
            }`}
            aria-pressed={active}
            title={opt.label}
          >
            {compact && opt.code === 'en' ? 'EN' : opt.nativeLabel}
          </button>
        );
      })}
    </div>
  );
};
