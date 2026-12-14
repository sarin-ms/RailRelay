-- Development examples based on the supplied channel posts. Times added are illustrative.
INSERT INTO notices (id, payload, published, source)
SELECT 'example-' || json_extract(value, '$.number'), json_set(value, '$.sample', json('true')),
       strftime('%Y-%m-%dT%H:%M:%SZ', '2026-12-14 12:51:00', '-' || key || ' hours'),
       'https://whatsapp.com/channel/0029VanyWdCF6smzRcEbbG2Z'
FROM json_each('[
  {
    "number":"56604", "name":"Shoranur – Coimbatore Passenger", "from":"Shoranur Jn", "to":"Coimbatore Jn",
    "status":"Rescheduled", "dates":["2026-12-22"], "change":"08:20 → 09:00", "impact":"Leaves 40 min later",
    "reason":"Track maintenance in Palakkad Division."
  },
  {
    "number":"12218", "name":"Kerala Sampark Kranti SF Express", "from":"Chandigarh", "to":"Thiruvananthapuram North",
    "status":"Delayed", "dates":["2026-12-09","2026-12-16","2026-12-23","2026-12-30","2027-01-06"],
    "change":"+30 min", "impact":"Planned delay en route", "reason":"Track maintenance in Palakkad Division."
  },
  {
    "number":"18189", "name":"Tatanagar – Ernakulam Express", "from":"Tatanagar", "to":"Ernakulam",
    "status":"Diverted", "dates":["2027-01-20"], "rangeEnd":"2027-01-29", "change":"Route change", "impact":"Via Cuttack Jn",
    "reason":"Maintenance works in Chakradharpur Division.",
    "via":"Rajkharsawan Jn, Jaroli, Jakhapura Jn, Cuttack Jn, Bhubaneswar, Khurda Road Jn, Brahmapur, Vizianagaram Jn",
    "skipped":"Chakradharpur, Goilkera, Manoharpur, Jaraikela, Bisra, Rourkela Jn, Rajgangpur, Bamra, Jharsuguda Jn, Sambalpur Jn, Bargarh Road, Balangir Jn, Titlagarh Jn, Kesinga, Ambadola, Muniguda, Rayagada, Parvatipuram, Bobbili Jn"
  },
  {
    "number":"06081", "name":"Santragachi Express Special", "from":"Thiruvananthapuram North", "to":"Santragachi Jn",
    "status":"Special", "dates":["2026-12-18","2026-12-25"], "change":"14:15", "impact":"Departs from Thiruvananthapuram North"
  },
  {
    "number":"10215", "name":"Madgaon – Ernakulam Weekly SF Express", "from":"Madgaon Jn", "to":"Ernakulam Jn",
    "status":"Delayed", "dates":["2026-12-13","2026-12-20","2026-12-27","2027-01-03"], "change":"+60 min", "impact":"Planned delay en route"
  },
  {
    "number":"18190", "name":"Ernakulam – Tatanagar Express", "from":"Ernakulam", "to":"Tatanagar",
    "status":"Diverted", "dates":["2027-01-19"], "rangeEnd":"2027-01-28", "change":"Route change", "impact":"Via Vizianagaram Jn",
    "via":"Vizianagaram Jn, Brahmapur, Khurda Road Jn, Bhubaneswar, Cuttack Jn, Jakhapura, Jaroli, Rajkharsawan Jn",
    "skipped":"Bobbili Jn, Parvatipuram, Rayagada, Muniguda, Ambadola, Kesinga, Titlagarh Jn, Balangir Jn, Bargarh Road, Sambalpur Jn, Jharsuguda Jn, Bamra, Rajgangpur, Rourkela Jn, Bisra, Jaraikela, Manoharpur, Goilkera, Chakradharpur"
  }
]');
