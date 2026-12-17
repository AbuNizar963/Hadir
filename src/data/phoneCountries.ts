// Phone country metadata adapted from DevJadhwani1/Lexorion-Horizon (MIT-licensed ISO 3166 dataset).
// Calling codes use the country-level E.164 prefix; shared plans retain their shared prefix.
export type PhoneCountry = {
  code: string;
  name: string;
  englishName: string;
  dialCode: string;
};

const COUNTRY_PHONE_DATA: ReadonlyArray<Pick<PhoneCountry, "code" | "englishName" | "dialCode">> = [
  {
    "code": "AF",
    "englishName": "Afghanistan",
    "dialCode": "93"
  },
  {
    "code": "AX",
    "englishName": "Åland Islands",
    "dialCode": "358"
  },
  {
    "code": "AL",
    "englishName": "Albania",
    "dialCode": "355"
  },
  {
    "code": "DZ",
    "englishName": "Algeria",
    "dialCode": "213"
  },
  {
    "code": "AS",
    "englishName": "American Samoa",
    "dialCode": "1"
  },
  {
    "code": "AD",
    "englishName": "Andorra",
    "dialCode": "376"
  },
  {
    "code": "AO",
    "englishName": "Angola",
    "dialCode": "244"
  },
  {
    "code": "AI",
    "englishName": "Anguilla",
    "dialCode": "1"
  },
  {
    "code": "AQ",
    "englishName": "Antarctica",
    "dialCode": "672"
  },
  {
    "code": "AG",
    "englishName": "Antigua and Barbuda",
    "dialCode": "1"
  },
  {
    "code": "AR",
    "englishName": "Argentina",
    "dialCode": "54"
  },
  {
    "code": "AM",
    "englishName": "Armenia",
    "dialCode": "374"
  },
  {
    "code": "AW",
    "englishName": "Aruba",
    "dialCode": "297"
  },
  {
    "code": "AU",
    "englishName": "Australia",
    "dialCode": "61"
  },
  {
    "code": "AT",
    "englishName": "Austria",
    "dialCode": "43"
  },
  {
    "code": "AZ",
    "englishName": "Azerbaijan",
    "dialCode": "994"
  },
  {
    "code": "BS",
    "englishName": "Bahamas",
    "dialCode": "1"
  },
  {
    "code": "BH",
    "englishName": "Bahrain",
    "dialCode": "973"
  },
  {
    "code": "BD",
    "englishName": "Bangladesh",
    "dialCode": "880"
  },
  {
    "code": "BB",
    "englishName": "Barbados",
    "dialCode": "1"
  },
  {
    "code": "BY",
    "englishName": "Belarus",
    "dialCode": "375"
  },
  {
    "code": "BE",
    "englishName": "Belgium",
    "dialCode": "32"
  },
  {
    "code": "BZ",
    "englishName": "Belize",
    "dialCode": "501"
  },
  {
    "code": "BJ",
    "englishName": "Benin",
    "dialCode": "229"
  },
  {
    "code": "BM",
    "englishName": "Bermuda",
    "dialCode": "1"
  },
  {
    "code": "BT",
    "englishName": "Bhutan",
    "dialCode": "975"
  },
  {
    "code": "BO",
    "englishName": "Bolivia",
    "dialCode": "591"
  },
  {
    "code": "BA",
    "englishName": "Bosnia and Herzegovina",
    "dialCode": "387"
  },
  {
    "code": "BW",
    "englishName": "Botswana",
    "dialCode": "267"
  },
  {
    "code": "BV",
    "englishName": "Bouvet Island",
    "dialCode": "47"
  },
  {
    "code": "BR",
    "englishName": "Brazil",
    "dialCode": "55"
  },
  {
    "code": "IO",
    "englishName": "British Indian Ocean Territory",
    "dialCode": "246"
  },
  {
    "code": "BN",
    "englishName": "Brunei Darussalam",
    "dialCode": "673"
  },
  {
    "code": "BG",
    "englishName": "Bulgaria",
    "dialCode": "359"
  },
  {
    "code": "BF",
    "englishName": "Burkina Faso",
    "dialCode": "226"
  },
  {
    "code": "BI",
    "englishName": "Burundi",
    "dialCode": "257"
  },
  {
    "code": "KH",
    "englishName": "Cambodia",
    "dialCode": "855"
  },
  {
    "code": "CM",
    "englishName": "Cameroon",
    "dialCode": "237"
  },
  {
    "code": "CA",
    "englishName": "Canada",
    "dialCode": "1"
  },
  {
    "code": "CV",
    "englishName": "Cape Verde",
    "dialCode": "238"
  },
  {
    "code": "KY",
    "englishName": "Cayman Islands",
    "dialCode": "1"
  },
  {
    "code": "CF",
    "englishName": "Central African Republic",
    "dialCode": "236"
  },
  {
    "code": "TD",
    "englishName": "Chad",
    "dialCode": "235"
  },
  {
    "code": "CL",
    "englishName": "Chile",
    "dialCode": "56"
  },
  {
    "code": "CN",
    "englishName": "China",
    "dialCode": "86"
  },
  {
    "code": "CX",
    "englishName": "Christmas Island",
    "dialCode": "61"
  },
  {
    "code": "CC",
    "englishName": "Cocos (Keeling) Islands",
    "dialCode": "61"
  },
  {
    "code": "CO",
    "englishName": "Colombia",
    "dialCode": "57"
  },
  {
    "code": "KM",
    "englishName": "Comoros",
    "dialCode": "269"
  },
  {
    "code": "CG",
    "englishName": "Congo",
    "dialCode": "242"
  },
  {
    "code": "CD",
    "englishName": "Congo, Democratic Republic of the",
    "dialCode": "243"
  },
  {
    "code": "CK",
    "englishName": "Cook Islands",
    "dialCode": "682"
  },
  {
    "code": "CR",
    "englishName": "Costa Rica",
    "dialCode": "506"
  },
  {
    "code": "CI",
    "englishName": "Côte d'Ivoire",
    "dialCode": "225"
  },
  {
    "code": "HR",
    "englishName": "Croatia",
    "dialCode": "385"
  },
  {
    "code": "CU",
    "englishName": "Cuba",
    "dialCode": "53"
  },
  {
    "code": "CW",
    "englishName": "Curaçao",
    "dialCode": "599"
  },
  {
    "code": "CY",
    "englishName": "Cyprus",
    "dialCode": "357"
  },
  {
    "code": "CZ",
    "englishName": "Czech Republic",
    "dialCode": "420"
  },
  {
    "code": "DK",
    "englishName": "Denmark",
    "dialCode": "45"
  },
  {
    "code": "DJ",
    "englishName": "Djibouti",
    "dialCode": "253"
  },
  {
    "code": "DM",
    "englishName": "Dominica",
    "dialCode": "1"
  },
  {
    "code": "DO",
    "englishName": "Dominican Republic",
    "dialCode": "1"
  },
  {
    "code": "EC",
    "englishName": "Ecuador",
    "dialCode": "593"
  },
  {
    "code": "EG",
    "englishName": "Egypt",
    "dialCode": "20"
  },
  {
    "code": "SV",
    "englishName": "El Salvador",
    "dialCode": "503"
  },
  {
    "code": "GQ",
    "englishName": "Equatorial Guinea",
    "dialCode": "240"
  },
  {
    "code": "ER",
    "englishName": "Eritrea",
    "dialCode": "291"
  },
  {
    "code": "EE",
    "englishName": "Estonia",
    "dialCode": "372"
  },
  {
    "code": "SZ",
    "englishName": "Eswatini",
    "dialCode": "268"
  },
  {
    "code": "ET",
    "englishName": "Ethiopia",
    "dialCode": "251"
  },
  {
    "code": "FK",
    "englishName": "Falkland Islands (Malvinas)",
    "dialCode": "500"
  },
  {
    "code": "FO",
    "englishName": "Faroe Islands",
    "dialCode": "298"
  },
  {
    "code": "FJ",
    "englishName": "Fiji",
    "dialCode": "679"
  },
  {
    "code": "FI",
    "englishName": "Finland",
    "dialCode": "358"
  },
  {
    "code": "FR",
    "englishName": "France",
    "dialCode": "33"
  },
  {
    "code": "GF",
    "englishName": "French Guiana",
    "dialCode": "594"
  },
  {
    "code": "PF",
    "englishName": "French Polynesia",
    "dialCode": "689"
  },
  {
    "code": "TF",
    "englishName": "French Southern Territories",
    "dialCode": "262"
  },
  {
    "code": "GA",
    "englishName": "Gabon",
    "dialCode": "241"
  },
  {
    "code": "GM",
    "englishName": "Gambia",
    "dialCode": "220"
  },
  {
    "code": "GE",
    "englishName": "Georgia",
    "dialCode": "995"
  },
  {
    "code": "DE",
    "englishName": "Germany",
    "dialCode": "49"
  },
  {
    "code": "GH",
    "englishName": "Ghana",
    "dialCode": "233"
  },
  {
    "code": "GI",
    "englishName": "Gibraltar",
    "dialCode": "350"
  },
  {
    "code": "GR",
    "englishName": "Greece",
    "dialCode": "30"
  },
  {
    "code": "GL",
    "englishName": "Greenland",
    "dialCode": "299"
  },
  {
    "code": "GD",
    "englishName": "Grenada",
    "dialCode": "1"
  },
  {
    "code": "GP",
    "englishName": "Guadeloupe",
    "dialCode": "590"
  },
  {
    "code": "GU",
    "englishName": "Guam",
    "dialCode": "1"
  },
  {
    "code": "GT",
    "englishName": "Guatemala",
    "dialCode": "502"
  },
  {
    "code": "GG",
    "englishName": "Guernsey",
    "dialCode": "44"
  },
  {
    "code": "GN",
    "englishName": "Guinea",
    "dialCode": "224"
  },
  {
    "code": "GW",
    "englishName": "Guinea-Bissau",
    "dialCode": "245"
  },
  {
    "code": "GY",
    "englishName": "Guyana",
    "dialCode": "592"
  },
  {
    "code": "HT",
    "englishName": "Haiti",
    "dialCode": "509"
  },
  {
    "code": "VA",
    "englishName": "Holy See (Vatican City State)",
    "dialCode": "39"
  },
  {
    "code": "HN",
    "englishName": "Honduras",
    "dialCode": "504"
  },
  {
    "code": "HK",
    "englishName": "Hong Kong",
    "dialCode": "852"
  },
  {
    "code": "HU",
    "englishName": "Hungary",
    "dialCode": "36"
  },
  {
    "code": "IS",
    "englishName": "Iceland",
    "dialCode": "354"
  },
  {
    "code": "IN",
    "englishName": "India",
    "dialCode": "91"
  },
  {
    "code": "ID",
    "englishName": "Indonesia",
    "dialCode": "62"
  },
  {
    "code": "IR",
    "englishName": "Iran, Islamic Republic of",
    "dialCode": "98"
  },
  {
    "code": "IQ",
    "englishName": "Iraq",
    "dialCode": "964"
  },
  {
    "code": "IE",
    "englishName": "Ireland",
    "dialCode": "353"
  },
  {
    "code": "IM",
    "englishName": "Isle of Man",
    "dialCode": "44"
  },
  {
    "code": "IL",
    "englishName": "Israel",
    "dialCode": "972"
  },
  {
    "code": "IT",
    "englishName": "Italy",
    "dialCode": "39"
  },
  {
    "code": "JM",
    "englishName": "Jamaica",
    "dialCode": "1"
  },
  {
    "code": "JP",
    "englishName": "Japan",
    "dialCode": "81"
  },
  {
    "code": "JE",
    "englishName": "Jersey",
    "dialCode": "44"
  },
  {
    "code": "JO",
    "englishName": "Jordan",
    "dialCode": "962"
  },
  {
    "code": "KZ",
    "englishName": "Kazakhstan",
    "dialCode": "7"
  },
  {
    "code": "KE",
    "englishName": "Kenya",
    "dialCode": "254"
  },
  {
    "code": "KI",
    "englishName": "Kiribati",
    "dialCode": "686"
  },
  {
    "code": "KP",
    "englishName": "Korea, Democratic People's Republic of",
    "dialCode": "850"
  },
  {
    "code": "KR",
    "englishName": "Korea, Republic of",
    "dialCode": "82"
  },
  {
    "code": "KW",
    "englishName": "Kuwait",
    "dialCode": "965"
  },
  {
    "code": "KG",
    "englishName": "Kyrgyzstan",
    "dialCode": "996"
  },
  {
    "code": "LA",
    "englishName": "Lao People's Democratic Republic",
    "dialCode": "856"
  },
  {
    "code": "LV",
    "englishName": "Latvia",
    "dialCode": "371"
  },
  {
    "code": "LB",
    "englishName": "Lebanon",
    "dialCode": "961"
  },
  {
    "code": "LS",
    "englishName": "Lesotho",
    "dialCode": "266"
  },
  {
    "code": "LR",
    "englishName": "Liberia",
    "dialCode": "231"
  },
  {
    "code": "LY",
    "englishName": "Libya",
    "dialCode": "218"
  },
  {
    "code": "LI",
    "englishName": "Liechtenstein",
    "dialCode": "423"
  },
  {
    "code": "LT",
    "englishName": "Lithuania",
    "dialCode": "370"
  },
  {
    "code": "LU",
    "englishName": "Luxembourg",
    "dialCode": "352"
  },
  {
    "code": "MO",
    "englishName": "Macao",
    "dialCode": "853"
  },
  {
    "code": "MG",
    "englishName": "Madagascar",
    "dialCode": "261"
  },
  {
    "code": "MW",
    "englishName": "Malawi",
    "dialCode": "265"
  },
  {
    "code": "MY",
    "englishName": "Malaysia",
    "dialCode": "60"
  },
  {
    "code": "MV",
    "englishName": "Maldives",
    "dialCode": "960"
  },
  {
    "code": "ML",
    "englishName": "Mali",
    "dialCode": "223"
  },
  {
    "code": "MT",
    "englishName": "Malta",
    "dialCode": "356"
  },
  {
    "code": "MH",
    "englishName": "Marshall Islands",
    "dialCode": "692"
  },
  {
    "code": "MQ",
    "englishName": "Martinique",
    "dialCode": "596"
  },
  {
    "code": "MR",
    "englishName": "Mauritania",
    "dialCode": "222"
  },
  {
    "code": "MU",
    "englishName": "Mauritius",
    "dialCode": "230"
  },
  {
    "code": "YT",
    "englishName": "Mayotte",
    "dialCode": "262"
  },
  {
    "code": "MX",
    "englishName": "Mexico",
    "dialCode": "52"
  },
  {
    "code": "FM",
    "englishName": "Micronesia, Federated States of",
    "dialCode": "691"
  },
  {
    "code": "MD",
    "englishName": "Moldova, Republic of",
    "dialCode": "373"
  },
  {
    "code": "MC",
    "englishName": "Monaco",
    "dialCode": "377"
  },
  {
    "code": "MN",
    "englishName": "Mongolia",
    "dialCode": "976"
  },
  {
    "code": "ME",
    "englishName": "Montenegro",
    "dialCode": "382"
  },
  {
    "code": "MS",
    "englishName": "Montserrat",
    "dialCode": "1"
  },
  {
    "code": "MA",
    "englishName": "Morocco",
    "dialCode": "212"
  },
  {
    "code": "MZ",
    "englishName": "Mozambique",
    "dialCode": "258"
  },
  {
    "code": "MM",
    "englishName": "Myanmar",
    "dialCode": "95"
  },
  {
    "code": "NA",
    "englishName": "Namibia",
    "dialCode": "264"
  },
  {
    "code": "NR",
    "englishName": "Nauru",
    "dialCode": "674"
  },
  {
    "code": "NP",
    "englishName": "Nepal",
    "dialCode": "977"
  },
  {
    "code": "NL",
    "englishName": "Netherlands",
    "dialCode": "31"
  },
  {
    "code": "NC",
    "englishName": "New Caledonia",
    "dialCode": "687"
  },
  {
    "code": "NZ",
    "englishName": "New Zealand",
    "dialCode": "64"
  },
  {
    "code": "NI",
    "englishName": "Nicaragua",
    "dialCode": "505"
  },
  {
    "code": "NE",
    "englishName": "Niger",
    "dialCode": "227"
  },
  {
    "code": "NG",
    "englishName": "Nigeria",
    "dialCode": "234"
  },
  {
    "code": "NU",
    "englishName": "Niue",
    "dialCode": "683"
  },
  {
    "code": "NF",
    "englishName": "Norfolk Island",
    "dialCode": "672"
  },
  {
    "code": "MK",
    "englishName": "North Macedonia",
    "dialCode": "389"
  },
  {
    "code": "MP",
    "englishName": "Northern Mariana Islands",
    "dialCode": "1"
  },
  {
    "code": "NO",
    "englishName": "Norway",
    "dialCode": "47"
  },
  {
    "code": "OM",
    "englishName": "Oman",
    "dialCode": "968"
  },
  {
    "code": "PK",
    "englishName": "Pakistan",
    "dialCode": "92"
  },
  {
    "code": "PW",
    "englishName": "Palau",
    "dialCode": "680"
  },
  {
    "code": "PS",
    "englishName": "Palestine, State of",
    "dialCode": "970"
  },
  {
    "code": "PA",
    "englishName": "Panama",
    "dialCode": "507"
  },
  {
    "code": "PG",
    "englishName": "Papua New Guinea",
    "dialCode": "675"
  },
  {
    "code": "PY",
    "englishName": "Paraguay",
    "dialCode": "595"
  },
  {
    "code": "PE",
    "englishName": "Peru",
    "dialCode": "51"
  },
  {
    "code": "PH",
    "englishName": "Philippines",
    "dialCode": "63"
  },
  {
    "code": "PN",
    "englishName": "Pitcairn",
    "dialCode": "64"
  },
  {
    "code": "PL",
    "englishName": "Poland",
    "dialCode": "48"
  },
  {
    "code": "PT",
    "englishName": "Portugal",
    "dialCode": "351"
  },
  {
    "code": "PR",
    "englishName": "Puerto Rico",
    "dialCode": "1"
  },
  {
    "code": "QA",
    "englishName": "Qatar",
    "dialCode": "974"
  },
  {
    "code": "RE",
    "englishName": "Réunion",
    "dialCode": "262"
  },
  {
    "code": "RO",
    "englishName": "Romania",
    "dialCode": "40"
  },
  {
    "code": "RU",
    "englishName": "Russian Federation",
    "dialCode": "7"
  },
  {
    "code": "RW",
    "englishName": "Rwanda",
    "dialCode": "250"
  },
  {
    "code": "BL",
    "englishName": "Saint Barthélemy",
    "dialCode": "590"
  },
  {
    "code": "SH",
    "englishName": "Saint Helena, Ascension and Tristan da Cunha",
    "dialCode": "290"
  },
  {
    "code": "KN",
    "englishName": "Saint Kitts and Nevis",
    "dialCode": "1"
  },
  {
    "code": "LC",
    "englishName": "Saint Lucia",
    "dialCode": "1"
  },
  {
    "code": "MF",
    "englishName": "Saint Martin (French part)",
    "dialCode": "590"
  },
  {
    "code": "PM",
    "englishName": "Saint Pierre and Miquelon",
    "dialCode": "508"
  },
  {
    "code": "VC",
    "englishName": "Saint Vincent and the Grenadines",
    "dialCode": "1"
  },
  {
    "code": "WS",
    "englishName": "Samoa",
    "dialCode": "685"
  },
  {
    "code": "SM",
    "englishName": "San Marino",
    "dialCode": "378"
  },
  {
    "code": "ST",
    "englishName": "Sao Tome and Principe",
    "dialCode": "239"
  },
  {
    "code": "SA",
    "englishName": "Saudi Arabia",
    "dialCode": "966"
  },
  {
    "code": "SN",
    "englishName": "Senegal",
    "dialCode": "221"
  },
  {
    "code": "RS",
    "englishName": "Serbia",
    "dialCode": "381"
  },
  {
    "code": "SC",
    "englishName": "Seychelles",
    "dialCode": "248"
  },
  {
    "code": "SL",
    "englishName": "Sierra Leone",
    "dialCode": "232"
  },
  {
    "code": "SG",
    "englishName": "Singapore",
    "dialCode": "65"
  },
  {
    "code": "SX",
    "englishName": "Sint Maarten (Dutch part)",
    "dialCode": "1"
  },
  {
    "code": "SK",
    "englishName": "Slovakia",
    "dialCode": "421"
  },
  {
    "code": "SI",
    "englishName": "Slovenia",
    "dialCode": "386"
  },
  {
    "code": "SB",
    "englishName": "Solomon Islands",
    "dialCode": "677"
  },
  {
    "code": "SO",
    "englishName": "Somalia",
    "dialCode": "252"
  },
  {
    "code": "ZA",
    "englishName": "South Africa",
    "dialCode": "27"
  },
  {
    "code": "GS",
    "englishName": "South Georgia and the South Sandwich Islands",
    "dialCode": "500"
  },
  {
    "code": "SS",
    "englishName": "South Sudan",
    "dialCode": "211"
  },
  {
    "code": "ES",
    "englishName": "Spain",
    "dialCode": "34"
  },
  {
    "code": "LK",
    "englishName": "Sri Lanka",
    "dialCode": "94"
  },
  {
    "code": "SD",
    "englishName": "Sudan",
    "dialCode": "249"
  },
  {
    "code": "SR",
    "englishName": "Suriname",
    "dialCode": "597"
  },
  {
    "code": "SJ",
    "englishName": "Svalbard and Jan Mayen",
    "dialCode": "47"
  },
  {
    "code": "SE",
    "englishName": "Sweden",
    "dialCode": "46"
  },
  {
    "code": "CH",
    "englishName": "Switzerland",
    "dialCode": "41"
  },
  {
    "code": "SY",
    "englishName": "Syrian Arab Republic",
    "dialCode": "963"
  },
  {
    "code": "TW",
    "englishName": "Taiwan, Province of China",
    "dialCode": "886"
  },
  {
    "code": "TJ",
    "englishName": "Tajikistan",
    "dialCode": "992"
  },
  {
    "code": "TZ",
    "englishName": "Tanzania, United Republic of",
    "dialCode": "255"
  },
  {
    "code": "TH",
    "englishName": "Thailand",
    "dialCode": "66"
  },
  {
    "code": "TL",
    "englishName": "Timor-Leste",
    "dialCode": "670"
  },
  {
    "code": "TG",
    "englishName": "Togo",
    "dialCode": "228"
  },
  {
    "code": "TK",
    "englishName": "Tokelau",
    "dialCode": "690"
  },
  {
    "code": "TO",
    "englishName": "Tonga",
    "dialCode": "676"
  },
  {
    "code": "TT",
    "englishName": "Trinidad and Tobago",
    "dialCode": "1"
  },
  {
    "code": "TN",
    "englishName": "Tunisia",
    "dialCode": "216"
  },
  {
    "code": "TR",
    "englishName": "Turkey",
    "dialCode": "90"
  },
  {
    "code": "TM",
    "englishName": "Turkmenistan",
    "dialCode": "993"
  },
  {
    "code": "TC",
    "englishName": "Turks and Caicos Islands",
    "dialCode": "1"
  },
  {
    "code": "TV",
    "englishName": "Tuvalu",
    "dialCode": "688"
  },
  {
    "code": "UG",
    "englishName": "Uganda",
    "dialCode": "256"
  },
  {
    "code": "UA",
    "englishName": "Ukraine",
    "dialCode": "380"
  },
  {
    "code": "AE",
    "englishName": "United Arab Emirates",
    "dialCode": "971"
  },
  {
    "code": "GB",
    "englishName": "United Kingdom",
    "dialCode": "44"
  },
  {
    "code": "US",
    "englishName": "United States",
    "dialCode": "1"
  },
  {
    "code": "UM",
    "englishName": "United States Minor Outlying Islands",
    "dialCode": "1"
  },
  {
    "code": "UY",
    "englishName": "Uruguay",
    "dialCode": "598"
  },
  {
    "code": "UZ",
    "englishName": "Uzbekistan",
    "dialCode": "998"
  },
  {
    "code": "VU",
    "englishName": "Vanuatu",
    "dialCode": "678"
  },
  {
    "code": "VE",
    "englishName": "Venezuela, Bolivarian Republic of",
    "dialCode": "58"
  },
  {
    "code": "VN",
    "englishName": "Viet Nam",
    "dialCode": "84"
  },
  {
    "code": "VG",
    "englishName": "Virgin Islands, British",
    "dialCode": "1"
  },
  {
    "code": "VI",
    "englishName": "Virgin Islands, U.S.",
    "dialCode": "1"
  },
  {
    "code": "WF",
    "englishName": "Wallis and Futuna",
    "dialCode": "681"
  },
  {
    "code": "EH",
    "englishName": "Western Sahara",
    "dialCode": "212"
  },
  {
    "code": "YE",
    "englishName": "Yemen",
    "dialCode": "967"
  },
  {
    "code": "ZM",
    "englishName": "Zambia",
    "dialCode": "260"
  },
  {
    "code": "ZW",
    "englishName": "Zimbabwe",
    "dialCode": "263"
  },
  {
    "code": "XK",
    "englishName": "Kosovo",
    "dialCode": "383"
  }
];

type RegionDisplayNames = {
  of(code: string): string | undefined;
};
type RegionDisplayNamesConstructor = new (
  locales: string[],
  options: { type: "region" },
) => RegionDisplayNames;

const DisplayNamesConstructor = (
  Intl as typeof Intl & {
    DisplayNames?: RegionDisplayNamesConstructor;
  }
).DisplayNames;

const arabicRegionNames = DisplayNamesConstructor
  ? new DisplayNamesConstructor(["ar"], { type: "region" })
  : null;

export const PHONE_COUNTRIES: PhoneCountry[] = COUNTRY_PHONE_DATA
  .map((country) => {
    const localizedName = arabicRegionNames?.of(country.code);
    return {
      ...country,
      name:
        country.code === "SY"
          ? "سوريا"
          : localizedName && localizedName !== country.code
            ? localizedName
            : country.englishName,
    };
  })
  .sort((a, b) => {
    if (a.code === "SY") return -1;
    if (b.code === "SY") return 1;
    return a.name.localeCompare(b.name, "ar");
  });

export function getPhoneCountryFlag(code: string): string {
  return [...code.toUpperCase()]
    .map((character) => String.fromCodePoint(127397 + character.charCodeAt(0)))
    .join("");
}
