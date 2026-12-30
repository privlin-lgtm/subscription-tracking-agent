@echo off
setlocal enabledelayedexpansion
rem This file lives in scripts\; everything below runs from the repo root, one level up.
cd /d "%~dp0.."

echo ============================================
echo  Subscription Tracking Agent - Starting Up
echo ============================================
echo.

rem Starting this project's Docker database next to one already on port 5432 either fails
rem or puts an empty database in front of the one that holds the data.
docker compose ps --status running --services 2>nul | findstr /x "db" >nul
if errorlevel 1 goto checkport
rem The Docker database listens on 127.0.0.1 only, so a listener on every address is another database.
netstat -an | findstr /l /c:"0.0.0.0:5432 " /c:"[::]:5432 " >nul
if errorlevel 1 goto startdb
echo This project's Docker database and another database are both running on port 5432,
echo so the app could open the wrong one.
echo Run scripts\stop-app.bat to stop the Docker database, then start again.
pause
exit /b 1

:checkport
netstat -an | findstr /r /c:":5432 .*LISTENING" >nul
if not errorlevel 1 goto existingdb
sc query type= service state= inactive | findstr /i /c:"SERVICE_NAME: postgresql" >nul
if errorlevel 1 goto startdb
echo PostgreSQL is installed on this PC but is not running, so Docker was not started.
echo Start the PostgreSQL service, then run this again.
echo To use this project's Docker database instead, run "docker compose up -d" first.
pause
exit /b 1

:startdb
echo [1/4] Starting Postgres via Docker...
docker compose up -d
if errorlevel 1 (
    echo.
    echo Could not start Docker containers. Make sure Docker Desktop is running, then try again.
    pause
    exit /b 1
)

echo [2/4] Waiting for Postgres to be ready...
set /a tries=0
:waitloop
docker compose exec -T db pg_isready -U postgres >nul 2>&1
if not errorlevel 1 goto ready
set /a tries+=1
if !tries! GEQ 30 (
    echo.
    echo Postgres did not become ready in time. Check "docker compose logs db".
    pause
    exit /b 1
)
timeout /t 2 >nul
goto waitloop

:existingdb
echo [1/4] A database is already running on port 5432. Using it; Docker is not started.
echo [2/4] Skipped: nothing to wait for.

:ready

echo [3/4] Applying database migrations...
call npx prisma migrate deploy
if errorlevel 1 (
    echo.
    echo Migration failed. See the error above.
    pause
    exit /b 1
)
call npm run db:seed >nul 2>&1
rem Fetch today's exchange rates for the combined spend total. Needs internet; safe to fail.
call npm run fx:refresh >nul 2>&1

echo [4/4] Starting the app...
start "Subscription Tracker - Dev Server (close this window to stop the app)" cmd /k npm run dev

timeout /t 6 >nul
start "" http://localhost:3000

echo.
echo The app is starting in a separate window titled "Subscription Tracker - Dev Server".
echo Close that window (or Ctrl+C in it) to stop the app. This window will close shortly.
timeout /t 4 >nul
