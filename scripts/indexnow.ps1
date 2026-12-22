# Windows version. Run AFTER a deploy is live:  powershell -File scripts/indexnow.ps1
$HostName = 'www.munchieskk.my'
$Key = 'e51c9284220e80cdcd1c6110c767f682'
$xml = [xml](Invoke-WebRequest -UseBasicParsing "https://$HostName/sitemap.xml").Content
$urls = @($xml.urlset.url | ForEach-Object { $_.loc })
if (-not $urls.Count) { throw 'No URLs found in the live sitemap; nothing sent.' }
$body = @{ host = $HostName; key = $Key; keyLocation = "https://$HostName/$Key.txt"; urlList = $urls } | ConvertTo-Json
$r = Invoke-WebRequest -UseBasicParsing -Method Post -ContentType 'application/json; charset=utf-8' -Uri 'https://api.indexnow.org/indexnow' -Body $body
Write-Host "IndexNow: sent $($urls.Count) URLs, answer HTTP $($r.StatusCode) (200 or 202 = accepted)"
